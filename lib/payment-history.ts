type HistoryQuery = PromiseLike<{ data: any[] | null; error: { message: string } | null }> & {
  order(column: string, options: { ascending: boolean }): HistoryQuery;
  range(from: number, to: number): HistoryQuery;
};

// Read every source before merging: paginating each source separately loses
// records when payments, refunds, waivers and transfers interleave.
export async function fetchPaymentHistorySource(source: () => HistoryQuery): Promise<any[]> {
  const rows: any[] = [];
  const batchSize = 500;
  for (let offset = 0; ; offset += batchSize) {
    const { data, error } = await source().order("id", { ascending: true }).range(offset, offset + batchSize - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < batchSize) return rows;
  }
}
