/**
 * 微信原生分享载荷构造（纯函数，单测锁定零隐私泄漏）。
 *
 * 原则：
 * - 公开内容（首页 / 资讯 / 学生部门 / 校历）分享带精准深链；
 * - 失物招领只取公开标题、类型与片区，绝不带私密核验特征（verificationTraits）与正文；
 * - 草稿、空态或受控门禁被拒态一律回落到校园页，避免暴露未公开帖子编号。
 */

export interface ShareAppPayload {
  title: string;
  path: string;
}

export interface ShareTimelinePayload {
  title: string;
  query: string;
}

export interface ShareableArticle {
  id: string;
  title: string;
}

export interface ShareableDepartment {
  id: string;
  name: string;
}

export interface ShareableLostFoundPost {
  postId: string;
  type: 'lost' | 'found';
  title: string;
  locationArea: string;
  status: string;
}

export function homeShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 校园课表与 AI 助手',
    path: '/pages/home/index',
  };
}

export function studyShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 备考计划、升学问答与答辩练习',
    path: '/pages/study/index',
  };
}

export function campusShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 校园资讯、学生部门与校历',
    path: '/pages/campus/index',
  };
}

export function calendarShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 校历与考试日期',
    path: '/pages/calendar/index',
  };
}

export function advancementShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 升学与实习官方原文问答',
    path: '/pages/advancement/index',
  };
}

export function newsListShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 广东岭南职业技术学院校园资讯',
    path: '/pages/news/index',
  };
}

export function newsDetailShare(article: ShareableArticle | null): ShareAppPayload {
  if (article === null || article.id === '' || article.title.trim() === '') return newsListShare();
  return {
    title: article.title.trim(),
    path: `/pages/news/detail/index?id=${encodeURIComponent(article.id)}`,
  };
}

export function newsDetailTimeline(article: ShareableArticle | null): ShareTimelinePayload {
  if (article === null || article.id === '' || article.title.trim() === '') {
    return { title: newsListShare().title, query: '' };
  }
  return {
    title: article.title.trim(),
    query: `id=${encodeURIComponent(article.id)}`,
  };
}

export function departmentsListShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 学生组织与部门答疑',
    path: '/pages/departments/index',
  };
}

export function departmentDetailShare(detail: ShareableDepartment | null): ShareAppPayload {
  if (detail === null || detail.id === '' || detail.name.trim() === '') return departmentsListShare();
  return {
    title: `${detail.name.trim()} · 部门资料与 AI 答疑`,
    path: `/pages/departments/detail/index?id=${encodeURIComponent(detail.id)}`,
  };
}

export function departmentDetailTimeline(detail: ShareableDepartment | null): ShareTimelinePayload {
  if (detail === null || detail.id === '' || detail.name.trim() === '') {
    return { title: departmentsListShare().title, query: '' };
  }
  return {
    title: `${detail.name.trim()} · 部门资料与 AI 答疑`,
    query: `id=${encodeURIComponent(detail.id)}`,
  };
}

export function lostFoundListShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 校园失物招领',
    path: '/pages/lost-found/index',
  };
}

/**
 * 失物招领详情分享：只取白名单公开字段（类型 / 标题 / 地点区域），
 * 草稿或受控拒绝态退回校园页，绝不拼接私密核验特征。
 */
export function lostFoundDetailShare(
  post: ShareableLostFoundPost | null,
  gateBlocked: boolean,
): ShareAppPayload {
  if (gateBlocked || post === null || post.postId === '' || post.status === 'draft') {
    return campusShare();
  }
  const prefix = post.type === 'lost' ? '寻物' : '拾获';
  const title = post.title.trim();
  if (title === '') return lostFoundListShare();
  const area = post.locationArea.trim();
  const suffix = area === '' ? '' : `（${area}）`;
  return {
    title: `${prefix}｜${title}${suffix}`,
    path: `/pages/lost-found/detail/index?id=${encodeURIComponent(post.postId)}`,
  };
}

export function focusShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 学习专注计时',
    path: '/pages/study/focus/index',
  };
}

export function posterShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 课表壁纸与备考战报',
    path: '/pages/poster/index',
  };
}

/** 课表工具箱分享：只带不含课名与教室的 30 位位掩码短口令。 */
export function timetableToolsShare(code?: string, week?: number): ShareAppPayload {
  const safeCode = typeof code === 'string' && /^LN-W\d{1,2}-[0-9A-F]{8}$/i.test(code.trim()) ? code.trim().toUpperCase() : '';
  if (safeCode !== '' && typeof week === 'number' && Number.isInteger(week) && week >= 1) {
    return {
      title: `快来比对第 ${week} 周共同空档约自习`,
      path: `/pages/timetable/tools/index?code=${encodeURIComponent(safeCode)}`,
    };
  }
  return {
    title: '岭南小栈 · 课表共同空档约自习与学分试算',
    path: '/pages/timetable/tools/index',
  };
}

export function timetableShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 个人课表导入与 AI 调课助手',
    path: '/pages/timetable/index',
  };
}

export function defenseShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 项目讲解与答辩三轮练习',
    path: '/pages/defense/index',
  };
}

export function fitnessShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 大学生体测国标估算与短板分析',
    path: '/pages/fitness/index',
  };
}

export function goalsShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 考试目标日与备考倒排计划',
    path: '/pages/goals/index',
  };
}

export function aiTrustShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · AI 服务透明度与月度成本看板',
    path: '/pages/campus/ai-trust/index',
  };
}

export function dashboardShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 学习效率看板与习惯打卡',
    path: '/pages/study/dashboard/index',
  };
}

export function tasksShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 跨课程作业总览与四象限',
    path: '/pages/study/tasks/index',
  };
}

export function notesShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 轻量课堂笔记与作业转化',
    path: '/pages/study/notes/index',
  };
}

export function dataHubShare(): ShareAppPayload {
  return {
    title: '岭南小栈 · 本机数据回收站与学习报告导出',
    path: '/pages/campus/data-hub/index',
  };
}
