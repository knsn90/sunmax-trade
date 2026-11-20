/**
 * Esenkim Faz 5 — Belge girişi servisi: Dropbox'a yükle → ek kaydı → Claude ile oku → farkları uygula.
 * SUNPLUS ek akışını (AttachmentsSection) değiştirmez; yalnız export_container profilinde çağrılır.
 */
import { supabase } from './supabase';
import { dropboxService } from './dropboxService';
import { tradeFileAttachmentsService } from './tradeFileAttachmentsService';
import { tradeFileService } from './tradeFileService';
import { transportService } from './transportService';
import { anthropicMessages } from '@/lib/anthropic';
import { EXTRACTION_SCHEMA, extractionPrompt, DOC_KINDS, type DocExtraction, type DiffRow, type DocKind } from '@/lib/esenkim/docIntake';
import type { TradeFile, TradeFileAttachment } from '@/types/database';

const MODEL = 'claude-opus-5-5';
const MAX_BYTES = 20 * 1024 * 1024;

export function readAsBase64(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Dosya okunamadı'));
    r.readAsDataURL(f);
  });
}

/** Fotoğrafları AI'a göndermeden önce küçült (uzun kenar ≤ 1600 px, JPEG). */
async function downscaleImage(f: File): Promise<{ data: string; mime: string }> {
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.85);
    return { data: url.split(',')[1] ?? '', mime: 'image/jpeg' };
  } catch {
    return { data: await readAsBase64(f), mime: f.type || 'image/jpeg' };
  }
}

export interface ExtractContext { fileNo: string; customer: string; containers: string[]; expectedAmount?: string }

async function callClaude(block: unknown, prompt: string, structured: boolean): Promise<Response> {
  return anthropicMessages({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    ...(structured ? { output_config: { format: { type: 'json_schema', schema: EXTRACTION_SCHEMA } } } : {}),
    messages: [{
      role: 'user',
      content: [block, { type: 'text', text: structured ? prompt : `${prompt}\n\nReturn ONLY a JSON object with these keys: ${EXTRACTION_SCHEMA.required.join(', ')}.` }],
    }],
  });
}

function parseExtraction(json: { content?: Array<{ type: string; text?: string }>; stop_reason?: string }): DocExtraction {
  if (json.stop_reason === 'refusal') throw new Error('Model belgeyi okumayı reddetti');
  const text = (json.content ?? []).filter(b => b.type === 'text').map(b => b.text ?? '').join('');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(json.stop_reason === 'max_tokens' ? 'Yanıt yarıda kesildi' : 'AI yanıtı okunamadı');
  const x = JSON.parse(m[0]) as DocExtraction;
  if (!DOC_KINDS.includes(x.doc_kind)) x.doc_kind = 'other';
  x.containers = Array.isArray(x.containers) ? x.containers : [];
  return x;
}

export async function extractDocument(f: File, ctx: ExtractContext): Promise<DocExtraction> {
  const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  const isImg = f.type.startsWith('image/');
  if (!isPdf && !isImg) throw new Error('AI okuma yalnız PDF ve fotoğraf için');
  let block: unknown;
  if (isPdf) {
    block = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await readAsBase64(f) } };
  } else {
    const img = await downscaleImage(f);
    block = { type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } };
  }
  const prompt = extractionPrompt(ctx);
  let res = await callClaude(block, prompt, true);
  // Şema reddedilirse (400) düz JSON isteğiyle tekrar dene
  if (res.status === 400) res = await callClaude(block, prompt, false);
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`AI okuma hatası (${res.status}) ${t.slice(0, 160)}`);
  }
  return parseExtraction(await res.json());
}

/** Dropbox'a (dosyanın bağlı klasörüne) yükle ve ek kaydı oluştur. Bağlı klasör yoksa reddeder. */
export async function uploadIntakeFile(file: TradeFile, f: File): Promise<TradeFileAttachment> {
  if (!file.dropbox_folder_path) throw new Error('Önce dosyaya Dropbox klasörü bağlayın (Ekler bölümü)');
  if (f.size > MAX_BYTES) throw new Error(`${f.name}: 20 MB sınırı`);
  const base64 = await readAsBase64(f);
  const up = await dropboxService.uploadAttachment(file.customer?.name ?? '', file.file_no, f.name, base64, file.dropbox_folder_path);
  return tradeFileAttachmentsService.create({
    trade_file_id: file.id,
    name: f.name,
    file_type: f.type || null,
    file_size_bytes: f.size,
    dropbox_url: up.viewLink,
    dropbox_path: up.filePath,
  });
}

export async function saveExtraction(attachmentId: string, x: DocExtraction): Promise<void> {
  const { error } = await supabase.from('trade_file_attachments')
    .update({ doc_kind: x.doc_kind, extracted: x, extracted_at: new Date().toISOString() })
    .eq('id', attachmentId);
  if (error) throw new Error(error.message);
}

export async function setDocKind(attachmentId: string, kind: DocKind | null): Promise<void> {
  const { error } = await supabase.from('trade_file_attachments').update({ doc_kind: kind }).eq('id', attachmentId);
  if (error) throw new Error(error.message);
}

/** Seçili fark satırlarını sisteme yaz; ek kaydına applied_at işaretle. */
export async function applyDiff(fileId: string, attachmentId: string, rows: DiffRow[]): Promise<number> {
  const filePatch: Record<string, string> = {};
  const platePatch = new Map<string, Record<string, string | number>>();
  for (const r of rows) {
    if (r.target.kind === 'file') filePatch[r.target.field] = String(r.value);
    else {
      const p = platePatch.get(r.target.plateId) ?? {};
      p[r.target.field] = r.value;
      platePatch.set(r.target.plateId, p);
    }
  }
  if (Object.keys(filePatch).length) await tradeFileService.updateOrderInfo(fileId, filePatch);
  for (const [id, v] of platePatch) await transportService.updatePlate(id, v);
  const { error } = await supabase.from('trade_file_attachments').update({ applied_at: new Date().toISOString() }).eq('id', attachmentId);
  if (error) throw new Error(error.message);
  return rows.length;
}
