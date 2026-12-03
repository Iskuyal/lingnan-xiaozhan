import { listNews, formatSyncTime, messageOf, LIST_LIMIT, SOURCE_LABEL } from '../../services/news/index';
import { NewsListItem, NewsSourceMeta } from '../../services/news/types';
import { newsListShare } from '../../services/share';

/** 只声明页面用到的事件字段，避免依赖 typings 内部结构。 */
interface TapEvent {
  currentTarget: { dataset: { id?: string; column?: string } };
}

interface InputEvent {
  detail: { value?: string };
}

type Status = 'loading' | 'ready' | 'empty' | 'error';
type NewsColumn = 'all' | 'campus' | 'tw';

/** 列表左侧的日期块：WXML 的表达式里没有 String#slice，日期拆解与栏目归类放在这里做。 */
interface NewsRow extends NewsListItem {
  day: string;
  month: string;
  column: 'campus' | 'tw';
  columnLabel: string;
}

function columnOf(url: string): 'campus' | 'tw' {
  return /\/tw\//i.test(url) ? 'tw' : 'campus';
}

function toRow(item: NewsListItem): NewsRow {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(item.date);
  const column = columnOf(item.url);
  return {
    ...item,
    day: valid ? item.date.slice(8, 10) : '--',
    month: valid ? `${Number(item.date.slice(5, 7))} 月` : '待核实',
    column,
    columnLabel: column === 'tw' ? '团委通知' : '校园动态',
  };
}

function filterNewsRows(items: NewsListItem[], activeColumn: NewsColumn, searchText: string) {
  const allRows = items.map(toRow);
  const columnCounts = {
    all: allRows.length,
    campus: allRows.filter((row) => row.column === 'campus').length,
    tw: allRows.filter((row) => row.column === 'tw').length,
  };
  const needle = searchText.trim().toLowerCase();
  const rows = allRows.filter((row) => {
    if (activeColumn !== 'all' && row.column !== activeColumn) return false;
    if (needle === '') return true;
    return row.title.toLowerCase().includes(needle) || row.date.toLowerCase().includes(needle);
  });
  return {
    rows,
    columnCounts,
    filteredEmpty: items.length > 0 && rows.length === 0,
  };
}
/** 页脚状态：加载更多只在 ready 时出现，与整页四态分开。 */
type MoreState = 'idle' | 'loading' | 'error';

Page({
  data: {
    status: 'loading' as Status,
    items: [] as NewsListItem[],
    /** 与 items 同序的展示行；items 保持服务原样，页面只在这里加渲染与本机筛选字段。 */
    rows: [] as NewsRow[],
    searchText: '',
    activeColumn: 'all' as NewsColumn,
    filteredEmpty: false,
    columnCounts: { all: 0, campus: 0, tw: 0 },
    source: { label: SOURCE_LABEL, syncedAt: '', fromServer: true } as NewsSourceMeta,
    syncedAtText: '',
    errorMessage: '',
    hasMore: false,
    moreState: 'idle' as MoreState,
  },
  /** 已向云端读取的条数，作为下一页的 skip；与界面条数分开，失败重试时页起点不漂移。 */
  fetched: 0,
  onLoad() {
    return this.load();
  },
  /** 读取云端已同步的资讯；失败时页面显示可重试的错误状态，不静默降级为旧内容。 */
  load() {
    this.fetched = 0;
    this.setData({
      status: 'loading',
      errorMessage: '',
      items: [],
      rows: [],
      filteredEmpty: false,
      columnCounts: { all: 0, campus: 0, tw: 0 },
      hasMore: false,
      moreState: 'idle',
    });
    return listNews(LIST_LIMIT, 0)
      .then((feed) => {
        this.fetched = feed.items.length;
        const view = filterNewsRows(feed.items, this.data.activeColumn, this.data.searchText);
        this.setData({
          items: feed.items,
          rows: view.rows,
          columnCounts: view.columnCounts,
          filteredEmpty: view.filteredEmpty,
          source: feed.meta,
          syncedAtText: formatSyncTime(feed.meta.syncedAt),
          status: feed.items.length === 0 ? 'empty' : 'ready',
          hasMore: feed.items.length >= LIST_LIMIT,
        });
      })
      .catch((error) => {
        this.setData({ status: 'error', errorMessage: messageOf(error) });
      });
  },
  /** 追加下一页；失败保留已有条目并进入可重试的页脚状态，重叠条目按 id 去重。 */
  loadMore() {
    if (this.data.status !== 'ready' || !this.data.hasMore || this.data.moreState === 'loading') return;
    this.setData({ moreState: 'loading', errorMessage: '' });
    return listNews(LIST_LIMIT, this.fetched)
      .then((feed) => {
        const known = new Set(this.data.items.map((item) => item.id));
        const fresh = feed.items.filter((item) => !known.has(item.id));
        this.fetched += feed.items.length;
        const items = this.data.items.concat(fresh);
        const view = filterNewsRows(items, this.data.activeColumn, this.data.searchText);
        this.setData({
          items,
          rows: view.rows,
          columnCounts: view.columnCounts,
          filteredEmpty: view.filteredEmpty,
          hasMore: feed.items.length >= LIST_LIMIT,
          moreState: 'idle',
        });
      })
      .catch((error) => {
        this.setData({ moreState: 'error', errorMessage: messageOf(error) });
      });
  },
  /** 纯本机搜索与栏目筛选：只在已加载的 items 内过滤，零新增云调用。 */
  onSearchInput(event: InputEvent) {
    const searchText = typeof event.detail?.value === 'string' ? event.detail.value : '';
    const view = filterNewsRows(this.data.items, this.data.activeColumn, searchText);
    this.setData({
      searchText,
      rows: view.rows,
      columnCounts: view.columnCounts,
      filteredEmpty: view.filteredEmpty,
    });
  },
  onClearSearch() {
    const view = filterNewsRows(this.data.items, this.data.activeColumn, '');
    this.setData({
      searchText: '',
      rows: view.rows,
      columnCounts: view.columnCounts,
      filteredEmpty: view.filteredEmpty,
    });
  },
  onPickColumn(event: TapEvent) {
    const raw = event.currentTarget.dataset.column;
    const activeColumn: NewsColumn = raw === 'campus' || raw === 'tw' ? raw : 'all';
    const view = filterNewsRows(this.data.items, activeColumn, this.data.searchText);
    this.setData({
      activeColumn,
      rows: view.rows,
      columnCounts: view.columnCounts,
      filteredEmpty: view.filteredEmpty,
    });
  },
  onResetFilters() {
    const view = filterNewsRows(this.data.items, 'all', '');
    this.setData({
      searchText: '',
      activeColumn: 'all',
      rows: view.rows,
      columnCounts: view.columnCounts,
      filteredEmpty: view.filteredEmpty,
    });
  },
  retryMore() {
    return this.loadMore();
  },
  onReachBottom() {
    return this.loadMore();
  },
  retry() {
    return this.load();
  },
  openDetail(event: TapEvent) {
    const id = event.currentTarget.dataset.id;
    if (id === undefined || id === '') return;
    wx.navigateTo({ url: `/pages/news/detail/index?id=${encodeURIComponent(id)}` });
  },
  goHome() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/home/index' });
  },
  onShareAppMessage() {
    return newsListShare();
  },
});