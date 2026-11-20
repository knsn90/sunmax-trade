/**
 * Esenkim Faz 3 — Kalite sertifikası servisi (quality_certificates).
 * Elle (uygulama) ve Claude Code (doc-intake, Faz 6) aynı fonksiyonları kullanır.
 * SUNPLUS bu tabloyu hiç kullanmaz.
 */
import { supabase } from './supabase';
import type { TradeFile, CompanySettings, Product } from '@/types/database';
import type { CoaTemplate, QcParameter, QualityCertificate } from '@/lib/esenkim/qualityCert';
import { parametersFromTemplate } from '@/lib/esenkim/qualityCert';
import { today } from '@/lib/formatters';

export type QualityCertPatch = Partial<Omit<QualityCertificate, 'id' | 'tenant_id' | 'trade_file_id' | 'created_at' | 'updated_at'>>;

const trUpper = (s: string) => s.toLocaleUpperCase('tr-TR');

export const qualityCertService = {
  async listByFile(fileId: string): Promise<QualityCertificate[]> {
    const { data, error } = await supabase
      .from('quality_certificates')
      .select('*')
      .eq('trade_file_id', fileId)
      .order('cert_no', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as QualityCertificate[];
  },

  /** Firmanın son sertifika numarası + 1 (RLS kendi tenant'ıyla sınırlar) */
  async nextCertNo(): Promise<number> {
    const { data, error } = await supabase
      .from('quality_certificates')
      .select('cert_no')
      .order('cert_no', { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    return ((data?.[0]?.cert_no as number | undefined) ?? 0) + 1;
  },

  async loadProduct(productId: string | null | undefined): Promise<Product | null> {
    if (!productId) return null;
    const { data, error } = await supabase.from('products').select('*').eq('id', productId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Product | null) ?? null;
  },

  /** Ürün şablonundan yeni taslak sertifika; norm değerleri otomatik, gerçek değerler boş */
  async createForFile(file: TradeFile, settings: CompanySettings | undefined, opts: { netWeightKg?: number | null; certNo?: number } = {}): Promise<QualityCertificate> {
    const product = await this.loadProduct(file.product_id);
    const t: CoaTemplate | null = product?.coa_template ?? null;
    const certNo = opts.certNo ?? await this.nextCertNo();
    const row = {
      trade_file_id: file.id,
      product_id: file.product_id ?? null,
      cert_no: certNo,
      cert_date: today(),
      importer: trUpper(settings?.company_name ?? ''),
      product_name: t?.product_name || file.goods_description || product?.name || '',
      standard: t?.standard ?? '',
      hs_code: product?.hs_code ?? '',
      net_weight_kg: opts.netWeightKg ?? null,
      batch_no: '',
      packing: t?.packing || file.packing_description || '',
      manufacturing_date: '',
      parameters: parametersFromTemplate(t),
      conclusion: t?.conclusion || (t?.standard ? `The product listed above complies with the requirements of ${t.standard}.` : ''),
    };
    const { data, error } = await supabase.from('quality_certificates').insert(row).select('*').single();
    if (error) {
      if (error.code === '23505') throw new Error(`Sertifika No. ${certNo} zaten kullanılmış`);
      throw new Error(error.message);
    }
    return data as QualityCertificate;
  },

  async update(id: string, patch: QualityCertPatch): Promise<QualityCertificate> {
    const { data, error } = await supabase.from('quality_certificates').update(patch).eq('id', id).select('*').single();
    if (error) {
      if (error.code === '23505') throw new Error('Bu sertifika numarası zaten kullanılmış');
      throw new Error(error.message);
    }
    return data as QualityCertificate;
  },

  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('quality_certificates').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },

  /** Sertifikanın standart / parametre / norm listesini ürün şablonu olarak kaydeder (gerçek değerler hariç) */
  async saveAsTemplate(productId: string, cert: Pick<QualityCertificate, 'standard' | 'product_name' | 'packing' | 'conclusion' | 'parameters'>): Promise<void> {
    const template: CoaTemplate = {
      standard: cert.standard,
      product_name: cert.product_name,
      packing: cert.packing,
      conclusion: cert.conclusion,
      parameters: (cert.parameters ?? []).filter((p: QcParameter) => p.name.trim()).map(p => ({ name: p.name.trim(), norm: p.norm.trim() })),
    };
    const { error } = await supabase.from('products').update({ coa_template: template }).eq('id', productId);
    if (error) throw new Error(error.message);
  },
};
