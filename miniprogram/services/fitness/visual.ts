/**
 * 体测结果可视化与提分差距分析（纯函数，严格不落盘、不联网、不篡改 estimate() 输出）。
 *
 * 依据《国家学生体质健康标准（2014年修订）》评分表，按已填单项算出：
 * - 7 项横向得分条进度与色阶（80+ 良好绿、60–79 及格金、60 以下警示红）；
 * - 每一项距离上一档评分阈值的精确差值（直接查 standard.ts 原表，不拍脑袋估算）；
 * - 按「失分 × 权重」挑出最拖分短板单项；
 * - 仅在 7 项全部计分（result.total !== null）时给出距下一等级的分差，缺项绝不伪造总分。
 */
import { FitnessInput, FitnessResult, ItemScore } from './index';
import { GradeBand, ItemTable, ScoreBreakpoint, Sex, WEIGHTS, itemsFor } from './standard';

export type FitnessBarTier = 'good' | 'mid' | 'low' | 'empty';

export interface FitnessVisualBar {
  key: ItemScore['key'];
  label: string;
  valueText: string;
  score: number | null;
  scoreText: string;
  weight: number;
  barPercent: number;
  tier: FitnessBarTier;
  nextGapText: string;
  isWeakest: boolean;
}

export interface FitnessWeakestItem {
  key: ItemScore['key'];
  label: string;
  score: number;
  weight: number;
  valueText: string;
  nextGapText: string;
  summaryText: string;
}

export interface FitnessVisualAnalysis {
  bars: FitnessVisualBar[];
  weakestItem: FitnessWeakestItem | null;
  nextGradeHint: string;
}

const WEIGHT_MAP: Record<ItemScore['key'], number> = {
  bmi: WEIGHTS.bmi,
  vitalCapacity: WEIGHTS.vitalCapacity,
  sprint50: WEIGHTS.sprint50,
  sitAndReach: WEIGHTS.sitAndReach,
  standingLongJump: WEIGHTS.standingLongJump,
  pullUp: WEIGHTS.strength,
  sitUp: WEIGHTS.strength,
  distanceRun: WEIGHTS.distanceRun,
};

function thresholdOf(row: ScoreBreakpoint, band: GradeBand): number {
  return band === 'freshman' ? row.freshman : row.senior;
}

function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return `${minutes}′${String(rest).padStart(2, '0')}″`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function rawValueFor(input: FitnessInput, key: ItemScore['key']): number | undefined {
  switch (key) {
    case 'vitalCapacity': return input.vitalCapacity;
    case 'sprint50': return input.sprint50;
    case 'sitAndReach': return input.sitAndReach;
    case 'standingLongJump': return input.standingLongJump;
    case 'pullUp':
    case 'sitUp':
      return input.strength;
    case 'distanceRun': return input.distanceRunSeconds;
    default: return undefined;
  }
}

/** 查 standard.ts 原表，找刚好高于当前分数的下一档，算出真实差值与总分增益。 */
function nextGapOf(
  key: ItemScore['key'],
  score: number | null,
  rawValue: number | undefined,
  sex: Sex,
  band: GradeBand,
  table: Record<string, ItemTable>,
  fallbackNote: string,
): { text: string; scoreGain: number } {
  if (score === null) {
    return { text: fallbackNote || '未填，不计入', scoreGain: 0 };
  }
  if (key === 'bmi') {
    if (score >= 100) return { text: '已达正常满分档', scoreGain: 0 };
    const range = sex === 'male' ? '17.9–23.9' : '17.2–23.9';
    return { text: `BMI 调至 ${range} 可达 100 分档`, scoreGain: 100 - score };
  }
  if (score >= 100) {
    return { text: '已达标准 100 分档', scoreGain: 0 };
  }
  const itemTable = table[key];
  if (itemTable === undefined || rawValue === undefined || !Number.isFinite(rawValue)) {
    return { text: fallbackNote || '', scoreGain: 0 };
  }
  // rows 按得分从高到低排，从后往前找第一档严格高于当前分数的目标档位。
  let targetRow: ScoreBreakpoint | null = null;
  for (let index = itemTable.rows.length - 1; index >= 0; index -= 1) {
    if (itemTable.rows[index].score > score) {
      targetRow = itemTable.rows[index];
      break;
    }
  }
  if (targetRow === null) return { text: '已达标准 100 分档', scoreGain: 0 };
  const target = thresholdOf(targetRow, band);
  const scoreGain = targetRow.score - score;

  if (itemTable.lowerIsBetter) {
    const diff = rawValue - target;
    if (key === 'distanceRun') {
      const fasterSec = Math.max(1, Math.ceil(diff));
      return {
        text: `距 ${targetRow.score} 分档还差 ${fasterSec} 秒（到达 ${formatClock(target)}）`,
        scoreGain,
      };
    }
    const faster = Math.max(0.1, round1(diff));
    return {
      text: `距 ${targetRow.score} 分档还差 ${faster} ${itemTable.unit}（到达 ${target} ${itemTable.unit}）`,
      scoreGain,
    };
  }

  const more = Math.max(0.1, round1(target - rawValue));
  const moreText = Number.isInteger(more) ? String(more) : more.toFixed(1);
  return {
    text: `距 ${targetRow.score} 分档还差 ${moreText} ${itemTable.unit}（到达 ${target} ${itemTable.unit}）`,
    scoreGain,
  };
}

function tierOf(score: number | null): FitnessBarTier {
  if (score === null) return 'empty';
  if (score >= 80) return 'good';
  if (score >= 60) return 'mid';
  return 'low';
}

function nextGradeHintOf(total: number | null): string {
  if (total === null) return '';
  if (total < 60) return `距及格差 ${(60 - total).toFixed(1)} 分`;
  if (total < 80) return `距良好差 ${(80 - total).toFixed(1)} 分`;
  if (total < 90) return `距优秀差 ${(90 - total).toFixed(1)} 分`;
  return '已达优秀档';
}

export function analyzeFitnessVisual(input: FitnessInput, result: FitnessResult): FitnessVisualAnalysis {
  const table = itemsFor(input.sex);

  // 先按「失分 × 权重」找最拖分短板（未满分的已填项里加权失分最大的一项）。
  let weakestKey: ItemScore['key'] | null = null;
  let maxDrag = -1;
  let weakestScore = 101;
  let weakestWeight = -1;

  for (const item of result.items) {
    if (item.score === null || item.score >= 100) continue;
    const weight = WEIGHT_MAP[item.key] ?? 0;
    const drag = (100 - item.score) * weight;
    if (
      drag > maxDrag
      || (drag === maxDrag && item.score < weakestScore)
      || (drag === maxDrag && item.score === weakestScore && weight > weakestWeight)
    ) {
      maxDrag = drag;
      weakestKey = item.key;
      weakestScore = item.score;
      weakestWeight = weight;
    }
  }

  let weakestItem: FitnessWeakestItem | null = null;
  const bars: FitnessVisualBar[] = result.items.map((item) => {
    const weight = WEIGHT_MAP[item.key] ?? 0;
    const rawValue = rawValueFor(input, item.key);
    const gap = nextGapOf(item.key, item.score, rawValue, input.sex, input.band, table, item.note);
    const isWeakest = weakestKey !== null && item.key === weakestKey;
    const barPercent = item.score === null ? 0 : Math.max(0, Math.min(100, item.score));

    if (isWeakest && item.score !== null) {
      const totalBoost = round1((gap.scoreGain * weight) / 100);
      const boostSuffix = totalBoost > 0 ? `，标准总分可提 ${totalBoost.toFixed(1)} 分` : '';
      weakestItem = {
        key: item.key,
        label: item.label,
        score: item.score,
        weight,
        valueText: item.valueText,
        nextGapText: gap.text,
        summaryText: `当前 ${item.valueText}；${gap.text}${boostSuffix}。`,
      };
    }

    return {
      key: item.key,
      label: item.label,
      valueText: item.valueText === '' ? '未填' : item.valueText,
      score: item.score,
      scoreText: item.score === null ? '未计分' : `${item.score} 分（权重 ${weight}%）`,
      weight,
      barPercent,
      tier: isWeakest ? 'low' : tierOf(item.score),
      nextGapText: gap.text,
      isWeakest,
    };
  });

  return {
    bars,
    weakestItem,
    nextGradeHint: nextGradeHintOf(result.total),
  };
}
