/**
 * 失物招领首页:丢失/拾获切换、类别/区域/日期/时段四组筛选、公开列表（v2 设计 01–03 屏）。
 *
 * 筛选全在服务端做:页面只把生效条件送上去,空态与「重置筛选」都以服务端结果为准。
 * 受控门禁(阶段二修订):任何一次读取被 `forbidden` 拒绝,整页换成说明,
 * 只留返回入口——重试不会变,给重试只会让未受邀账号反复打接口。
 */
import {
  DATE_RANGE_OPTIONS,
  LOCATION_AREAS,
  POST_CATEGORIES,
  POST_STATUS_LABEL,
  TIME_SLOT_OPTIONS,
  listPosts,
  postsOf,
  transportMessage,
  userMessage,
} from '../../services/lost-found/index';
import { PostType, PostView, TimeSlot } from '../../services/lost-found/types';
import { formatPostTime } from '../../services/lost-found/format';
import { campusShare, lostFoundListShare } from '../../services/share';

interface DatasetEvent {
  currentTarget: { dataset: { type?: string; category?: string; area?: string; range?: string; slot?: string; id?: string } };
}

type DateRange = 'recent' | 'today' | 'earlier';

const ALL_CATEGORY = '全部类别';
const ALL_AREA = '全部区域';

type ListPost = PostView & { timeLabel: string };

Page({
  data: {
    activeType: 'found' as PostType,
    activeCategory: ALL_CATEGORY,
    activeArea: ALL_AREA,
    // 界面状态一律存**胶囊文案**:dataset 里传的就是文案,WXML 的高亮也用文案比较。
    // 取值域与文案的映射只在 queryOf 里发生,避免「存了 value 又拿 label 比」这类错配。
    activeDateRange: '近 7 天',
    activeTimeSlot: '全部时段',

    categories: [ALL_CATEGORY as string].concat([...POST_CATEGORIES]),
    areas: [ALL_AREA as string].concat([...LOCATION_AREAS]),
    dateRanges: DATE_RANGE_OPTIONS.map((option) => option.label),
    timeSlots: TIME_SLOT_OPTIONS.map((option) => option.label),

    filtersExpanded: false,
    filterCount: 0,
    filterSummary: '',
    posts: [] as ListPost[],
    statusLabelOf: POST_STATUS_LABEL,
    loading: false,
    error: '',
    /** 受控门禁关闭或账号未受邀:整页换成「暂未开放」,不展示任何帖子。 */
    gateBlocked: false,
    gateMessage: '',
    /** 空态文案要带上生效的筛选条件,避免用户以为整库为空。 */
    emptyHint: '',
    /** 请求序号:只让最后一次发出的请求的结果落地。 */
    requestSeq: 0,
  },

  onLoad() {
    return this.loadList();
  },

  onShow() {
    // 从详情/交接页返回时必须重读:交接会改帖子状态,列表不能停在旧快照。
    if (this.data.gateBlocked) return undefined;
    return this.loadList();
  },

  /** 把界面胶囊换算成服务端查询值(文案 → 取值域的唯一一处)。 */
  queryOf(): {
    type: PostType;
    category?: string;
    locationArea?: string;
    dateRange: DateRange;
    timeSlot: TimeSlot;
    page: number;
    pageSize: number;
  } {
    const data = this.data;
    const range = DATE_RANGE_OPTIONS.find((option) => option.label === data.activeDateRange || option.value === data.activeDateRange);
    const slot = TIME_SLOT_OPTIONS.find((option) => option.label === data.activeTimeSlot || option.value === data.activeTimeSlot);
    return {
      type: data.activeType,
      category: data.activeCategory === ALL_CATEGORY ? undefined : data.activeCategory,
      locationArea: data.activeArea === ALL_AREA ? undefined : data.activeArea,
      dateRange: range === undefined ? 'recent' : range.value,
      timeSlot: slot === undefined ? 'all' : slot.value,
      page: 0,
      pageSize: 20,
    };
  },

  loadList() {
    // 请求序号:快速切换筛选时,先发出的旧请求可能后回来。只让「最后一次发出的请求」
    // 的结果落地,否则用户看到的列表与选中的胶囊会对不上。
    const seq = (this.data.requestSeq ?? 0) + 1;
    const query = this.queryOf();
    const { activeCategory, activeArea, activeDateRange, activeTimeSlot } = this.data;
    const drawerFilters = [
      query.locationArea ? activeArea : '',
      query.dateRange !== 'recent' ? activeDateRange : '',
      query.timeSlot !== 'all' ? activeTimeSlot : '',
    ].filter(Boolean);
    this.setData({
      loading: true, error: '', requestSeq: seq,
      filterCount: drawerFilters.length,
      filterSummary: [query.category ? activeCategory : '', ...drawerFilters].filter(Boolean).join(' · '),
    });
    return listPosts(query)
      .then((result) => {
        if (seq !== this.data.requestSeq) return;
        if (!result.ok) {
          // forbidden 是受控拒绝,不是「读取失败」:换整页说明,不给重试按钮。
          if (result.failureClass === 'forbidden') {
            this.setData({
              loading: false, gateBlocked: true, gateMessage: userMessage(result), posts: [], error: '', emptyHint: '',
            });
            return;
          }
          this.setData({ loading: false, error: userMessage(result), posts: [] });
          return;
        }
        const posts = postsOf(result);
        this.setData({
          loading: false,
          gateBlocked: false,
          posts: posts.map((post) => ({ ...post, timeLabel: formatPostTime(post.timeRange, post.timeSlot) })),
          emptyHint: posts.length === 0 ? this.describeFilters() : '',
        });
      })
      .catch((error) => {
        if (seq !== this.data.requestSeq) return;
        this.setData({ loading: false, error: transportMessage(error), posts: [] });
      });
  },

  /** 空态文案:把生效的筛选条件说出来。 */
  describeFilters(): string {
    const data = this.data;
    const parts: string[] = [];
    if (data.activeArea !== ALL_AREA) parts.push(data.activeArea);
    if (data.activeCategory !== ALL_CATEGORY) parts.push(data.activeCategory);
    parts.push(data.activeDateRange);
    if (data.activeTimeSlot !== '全部时段') parts.push(data.activeTimeSlot);
    return `${parts.join(' · ')}没有${data.activeType === 'found' ? '拾获' : '丢失'}信息`;
  },

  switchType(event: DatasetEvent) {
    const type = event.currentTarget.dataset.type;
    if (type !== 'lost' && type !== 'found') return;
    if (type === this.data.activeType) return;
    this.setData({ activeType: type });
    return this.loadList();
  },

  pickCategory(event: DatasetEvent) {
    const category = event.currentTarget.dataset.category;
    if (typeof category !== 'string' || category === '') return;
    this.setData({ activeCategory: category });
    return this.loadList();
  },

  pickArea(event: DatasetEvent) {
    const area = event.currentTarget.dataset.area;
    if (typeof area !== 'string' || area === '') return;
    this.setData({ activeArea: area });
    return this.loadList();
  },

  pickDateRange(event: DatasetEvent) {
    const label = event.currentTarget.dataset.range;
    const option = DATE_RANGE_OPTIONS.find((item) => item.label === label || item.value === label);
    if (option === undefined) return undefined;
    this.setData({ activeDateRange: option.label });
    return this.loadList();
  },

  pickTimeSlot(event: DatasetEvent) {
    const label = event.currentTarget.dataset.slot;
    const option = TIME_SLOT_OPTIONS.find((item) => item.label === label || item.value === label);
    if (option === undefined) return undefined;
    this.setData({ activeTimeSlot: option.label });
    return this.loadList();
  },

  toggleFilters() {
    if (!this.data.gateBlocked) this.setData({ filtersExpanded: !this.data.filtersExpanded });
  },

  /** 清除四组筛选，保留当前分段。 */
  resetFilters() {
    this.setData({
      activeCategory: ALL_CATEGORY,
      activeArea: ALL_AREA,
      activeDateRange: '近 7 天',
      activeTimeSlot: '全部时段',
    });
    return this.loadList();
  },

  retry() {
    return this.loadList();
  },

  openDetail(event: DatasetEvent) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    wx.navigateTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(id)}` });
  },

  goPublish() {
    if (this.data.gateBlocked) return;
    const typeQuery = this.data.activeType === 'lost' ? '?type=lost' : '';
    wx.navigateTo({ url: `/pages/lost-found/publish/index${typeQuery}` });
  },

  goMine() {
    if (this.data.gateBlocked) return;
    wx.navigateTo({ url: '/pages/lost-found/mine/index' });
  },

  /** 受控拒绝页的出口:回校园页(那里也不显示第三张卡片)。 */
  goCampus() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },

  onShareAppMessage() {
    return this.data.gateBlocked ? campusShare() : lostFoundListShare();
  },
});
