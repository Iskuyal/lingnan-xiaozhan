/**
 * 失物招领首页:丢失/拾获切换、类别筛选、公开列表(设计图 01/02)。
 */
import {
  POST_CATEGORIES,
  listPosts,
  postsOf,
  transportMessage,
  userMessage,
} from '../../services/lost-found/index';
import { PostType, PostView } from '../../services/lost-found/types';

interface DatasetEvent {
  currentTarget: { dataset: { type?: string; category?: string; id?: string } };
}

Page({
  data: {
    activeType: 'found' as PostType,
    activeCategory: '',
    categories: ['全部类别' as string].concat([...POST_CATEGORIES]),
    posts: [] as PostView[],
    loading: false,
    error: '',
    /** 受控闸门关闭或账号未受邀:整页换成「暂未开放」,不展示任何帖子。 */
    gateBlocked: false,
    gateMessage: '',
  },

  onLoad() {
    this.loadList();
  },

  loadList() {
    this.setData({ loading: true, error: '' });
    return listPosts({
      type: this.data.activeType,
      category: this.data.activeCategory === '全部类别' ? undefined : this.data.activeCategory,
      page: 0,
      pageSize: 20,
    })
      .then((result) => {
        if (!result.ok) {
          // forbidden 是受控拒绝,不是「读取失败」:换整页说明,不给重试按钮
          // ——重试也不会变,只会让未授权账号反复打接口。
          if (result.failureClass === 'forbidden') {
            this.setData({ loading: false, gateBlocked: true, gateMessage: userMessage(result), posts: [] });
            return;
          }
          this.setData({ loading: false, error: userMessage(result), posts: [] });
          return;
        }
        this.setData({ loading: false, gateBlocked: false, posts: postsOf(result) });
      })
      .catch((error) => {
        this.setData({ loading: false, error: transportMessage(error), posts: [] });
      });
  },

  switchType(event: DatasetEvent) {
    const type = event.currentTarget.dataset.type;
    if (type !== 'lost' && type !== 'found') return;
    this.setData({ activeType: type, activeCategory: '全部类别' });
    this.loadList();
  },

  pickCategory(event: DatasetEvent) {
    const category = event.currentTarget.dataset.category;
    if (typeof category !== 'string') return;
    this.setData({ activeCategory: category });
    this.loadList();
  },

  retry() {
    this.loadList();
  },

  openDetail(event: DatasetEvent) {
    const id = event.currentTarget.dataset.id;
    if (typeof id !== 'string' || id === '') return;
    wx.navigateTo({ url: `/pages/lost-found/detail/index?id=${encodeURIComponent(id)}` });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/lost-found/publish/index' });
  },

  goMine() {
    wx.navigateTo({ url: '/pages/lost-found/mine/index' });
  },

  /** 受控拒绝页的出口:回校园页(那里也不显示第三张卡片)。 */
  goCampus() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/campus/index' }),
    });
  },
});
