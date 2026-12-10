/**
 * 判题热路径微基准：解析题面 → 判题 → 组装结果 JSON。
 * 目标（GOAL.md）：单请求 CPU ≤ 0.5ms；这里用「一次判题的纯 CPU 耗时」做代理指标。
 *
 * 运行：node bench/grade.ts
 */
import { grade, gradedPayload, unpack } from '../worker/src/domain.ts';

const SAMPLE = JSON.stringify({
  options: [
    { id: '1', description: '化学反应的本质是旧化学键的断裂和新化学键的形成', explanation: '正确。化学反应的过程就是反应物化学键断裂、生成物化学键形成的过程。' },
    { id: '2', description: '化学反应中只发生旧化学键的断裂', explanation: '错误。化学反应中既有旧键断裂又有新键形成，只说断裂不完整。' },
    { id: '3', description: '化学反应中只发生新化学键的形成', explanation: '错误。只形成新键而不断裂旧键的反应是不存在的。' },
    { id: '4', description: '化学反应中元素的种类和原子的种类都会改变', explanation: '错误。化学反应遵循原子守恒。' },
  ],
  answer: ['1', '2'],
});

const ROW = {
  id: 1,
  stem: '下列关于化学反应实质的说法正确的是（　）',
  qtype: '多选题',
  module: '基础',
  difficulty: '简单',
  explanation: '化学反应的实质是旧键断裂、新键形成。',
  payload: SAMPLE,
};

const question = unpack(ROW);
const CASES = [['1', '2'], ['2'], ['1', '3', '2'], ['4']];

function run(n: number): { ns: number; bytes: number } {
  let bytes = 0;
  const start = process.hrtime.bigint();
  for (let index = 0; index < n; index += 1) {
    const values = CASES[index % CASES.length] as string[];
    const graded = grade(question, values);
    bytes += JSON.stringify(gradedPayload(question, graded.userAnswer, graded.correct)).length;
  }
  return { ns: Number(process.hrtime.bigint() - start), bytes };
}

const WARMUP = 20_000;
const N = 200_000;
run(WARMUP);
const { ns } = run(N);
const micros = ns / N / 1000;
const opsPerSecond = N / (ns / 1e9);

console.log('判题热路径（解析 + 判题 + 组装结果）');
console.log('  迭代     ' + N.toLocaleString('en-US'));
console.log('  平均     ' + micros.toFixed(2) + ' µs/op');
console.log('  吞吐     ' + Math.round(opsPerSecond).toLocaleString('en-US') + ' ops/s');
console.log('  折算     ' + (micros / 1000).toFixed(3) + ' ms CPU / 次作答');

const BUDGET_MICROS = 500; // GOAL: ≤0.5ms CPU/请求
if (micros > BUDGET_MICROS) {
  console.error('FAIL: 判题热路径 ' + micros.toFixed(1) + 'µs 超出预算 ' + BUDGET_MICROS + 'µs');
  process.exit(1);
}
console.log('PASS: 低于 0.5ms CPU 预算');
