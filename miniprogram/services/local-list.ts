/** 展示可过滤坏条目。写前必须完整读到旧列表，不能以降级结果覆盖原数据。 */
export function readLocalList<T extends { id: string }>(
  key: string,
  label: string,
  normalize: (rows: unknown[]) => T[],
  mode: 'display' | 'write',
): T[] {
  try {
    const raw: unknown = wx.getStorageSync(key);
    if (raw === '' || raw === null || raw === undefined) return [];
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) throw new Error('列表格式错误');
    const rows = normalize(parsed);
    if (mode === 'write') {
      const ids = new Set(rows.map((row) => row.id));
      if (ids.size !== parsed.length || parsed.some((row) =>
        typeof row?.id !== 'string' || !row.id.trim() || !ids.delete(row.id))) {
        throw new Error('记录损坏或编号重复');
      }
    }
    return rows;
  } catch {
    if (mode === 'display') return [];
    throw new Error(`无法读取${label}，请保留原数据并重试`);
  }
}
