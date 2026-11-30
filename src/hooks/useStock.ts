import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { stockService, type StockReceiptInput } from '@/services/stockService';

export const stockKeys = {
  all: ['stock'] as const,
  data: ['stock', 'data'] as const,
  warehouses: ['stock', 'warehouses'] as const,
  orderWarehouse: (fileId: string) => ['stock', 'order-warehouse', fileId] as const,
};

export function useStockData(enabled = true) {
  return useQuery({ queryKey: stockKeys.data, queryFn: stockService.getStockData, enabled, staleTime: 60_000 });
}

export function useWarehouses() {
  return useQuery({ queryKey: stockKeys.warehouses, queryFn: stockService.listWarehouses, staleTime: 5 * 60_000 });
}

export function useOrderWarehouseId(fileId?: string) {
  return useQuery({
    queryKey: stockKeys.orderWarehouse(fileId ?? ''),
    queryFn: () => stockService.getOrderWarehouseId(fileId!),
    enabled: !!fileId,
    retry: false, // migration uygulanmadıysa kolon yok → sessizce kartı gizle
    staleTime: 60_000,
  });
}

function useStockMutation<TArgs, TRes = unknown>(fn: (a: TArgs) => Promise<TRes>, success?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: stockKeys.all });
      qc.invalidateQueries({ queryKey: ['transport_plan'] });
      if (success) toast.success(success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export const useCreateWarehouse = () => useStockMutation((name: string) => stockService.createWarehouse(name), 'Depo eklendi');
export const useCreateReceipt = () => useStockMutation((i: StockReceiptInput) => stockService.createReceipt(i), 'Stok girişi kaydedildi');
export const useUpdateReceipt = () =>
  useStockMutation(({ id, values }: { id: string; values: Partial<StockReceiptInput> }) => stockService.updateReceipt(id, values));
export const useDeleteReceipt = () => useStockMutation((id: string) => stockService.deleteReceipt(id), 'Stok girişi silindi');
export const useSetOrderWarehouse = () =>
  useStockMutation(({ fileId, warehouseId }: { fileId: string; warehouseId: string | null }) =>
    stockService.setOrderWarehouse(fileId, warehouseId), 'Depo bağlantısı güncellendi');
export const useSetWarehouseActive = () =>
  useStockMutation(({ id, isActive }: { id: string; isActive: boolean }) =>
    stockService.setWarehouseActive(id, isActive));

export const useSetWarehouseCapacity = () =>
  useStockMutation(({ id, cap }: { id: string; cap: { wagon_units: number; wagon_groups: { count: number; units: number }[] } }) =>
    stockService.setWarehouseCapacity(id, cap));
export const useSetWarehouseSequence = () =>
  useStockMutation(({ id, sequence }: { id: string; sequence: string[] }) => stockService.setWarehouseSequence(id, sequence));
