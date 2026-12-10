import { describe, expect, it } from 'vitest';
import { answerText, buildFilters, durationText, filtersFromQuery, grade, reviewPlan, unpack } from '../src/domain';

const payload = JSON.stringify({
  options: [
    { id: '1', description: '甲', explanation: '甲对' },
    { id: '2', description: '乙', explanation: '乙对' },
    { id: '3', description: '丙', explanation: '' },
  ],
  answer: ['1', '2'],
});

const row = {
  id: 7,
  stem: '题干',
  qtype: '多选题',
  module: '基础',
  difficulty: '简单',
  explanation: '总解析',
  payload,
};

describe('判题', () => {
  it('多选全对', () => {
    const question = unpack(row);
    expect(grade(question, ['2', '1']).correct).toBe(1);
    expect(grade(question, ['2', '1']).userAnswer).toBe('1,2');
  });

  it('多选少选 / 多选错选都算错', () => {
    const question = unpack(row);
    expect(grade(question, ['1']).correct).toBe(0);
    expect(grade(question, ['1', '2', '3']).correct).toBe(0);
  });

  it('填空忽略首尾空白，保留内部空格、大小写与标点', () => {
    const blank = unpack({ ...row, qtype: '填空题', payload: JSON.stringify({ options: [], answer: ['A, B'] }) });
    expect(grade(blank, [' A, B '])).toEqual({ userAnswer: 'A, B', correct: 1 });
    for (const values of [[], ['   '], ['a, B'], ['A,B'], ['A，B']]) {
      expect(grade(blank, values).correct).toBe(0);
    }
  });

  it('兼容旧编辑器生成的填空选项 ID，同时保留正规存储的数字答案', () => {
    const legacy = unpack({ ...row, qtype: '填空题', payload: JSON.stringify({
      options: [{ id: '1', description: '北京' }], answer: ['1'],
    }) });
    expect(legacy.options).toEqual([]);
    expect(grade(legacy, ['北京']).correct).toBe(1);
    expect(grade(legacy, ['1']).correct).toBe(0);
    const numeric = unpack({ ...row, qtype: '填空题', payload: JSON.stringify({ options: [], answer: ['1'] }) });
    expect(grade(numeric, ['1']).correct).toBe(1);
  });

  it('payload 缺 id 时按位置补齐，不返回空串', () => {
    const broken = unpack({
      ...row,
      payload: JSON.stringify({ options: [{ description: '甲' }, { description: '乙' }, { description: '丙' }], answer: ['1'] }),
    });
    expect(broken.options.map((option) => option.id)).toEqual(['1', '2', '3']);
    // 空 id 会让前端 {#each (option.id)} 抛 each_key_duplicate，整块题面不渲染
    expect(new Set(broken.options.map((option) => option.id)).size).toBe(3);
  });
});

describe('复习调度', () => {
  it('首次答对一天后复习', () => {
    expect(reviewPlan(null, true, '2026-10-01').due_date).toBe('2026-10-02');
  });

  it('连续答对间隔变长', () => {
    const first = reviewPlan(null, true, '2026-10-01');
    const second = reviewPlan({ ...first }, true, second_day(first.due_date));
    expect(second.interval_days).toBeGreaterThan(first.interval_days);
  });

  it('答错重置为一天且 ease 下调', () => {
    const plan = reviewPlan({ interval_days: 10, ease: 2.5, reps: 3, lapses: 0 }, false, '2026-10-01');
    expect(plan.interval_days).toBe(1);
    expect(plan.due_date).toBe('2026-10-02');
    expect(plan.ease).toBeCloseTo(2.3);
  });
});

function second_day(day: string): string {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

describe('过滤与展示', () => {
  it('搜索/题型/模块拼进 WHERE 并带参数', () => {
    const values = filtersFromQuery(new URLSearchParams('search=化学&type=单选题&module=基础'));
    const built = buildFilters(values, 'all', 1);
    expect(built.where).toContain('q.stem LIKE ?');
    expect(built.where).toContain('q.qtype = ?');
    expect(built.where).toContain("json_each(q.payload, '$.answer')");
    expect(built.params).toEqual(['%化学%', '%化学%', '%化学%', '%化学%', '单选题', '基础']);
  });

  it('收藏与错题走 EXISTS', () => {
    expect(buildFilters({ search: '', type: '', module: '', difficulty: '' }, 'favorites', 2).where).toContain('favorites');
    expect(buildFilters({ search: '', type: '', module: '', difficulty: '' }, 'wrong', 2).where).toContain('correct = 0');
  });

  it('答案文本按字母排序，填空题不排序', () => {
    expect(answerText('2,1', { '1': 'A', '2': 'B' })).toBe('AB');
    expect(answerText('北京', {})).toBe('北京');
    expect(answerText('', {})).toBe('未作答');
  });

  it('时长文案', () => {
    expect(durationText(45)).toBe('45 秒');
    expect(durationText(125)).toBe('2 分 5 秒');
    expect(durationText(3600)).toBe('1 小时');
  });
});
