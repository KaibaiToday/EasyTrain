import { describe, expect, it } from 'vitest';
import { hasMath, hasRich, insertRich, lintRich, normalizeMathDelimiters, parseRich, plainRich, RICH_LIMITS } from '@easytrain/shared';

const text = (input: string) => parseRich(input).filter((segment) => segment.kind === 'text');

describe('parseRich · 纯文本', () => {
  it('没有 token 时就是一段文字', () => {
    expect(parseRich('如图所示，求加速度。')).toEqual([{ kind: 'text', text: '如图所示，求加速度。' }]);
  });

  it('空串给出空数组', () => {
    expect(parseRich('')).toEqual([]);
  });
});

describe('parseRich · 公式', () => {
  it('行内公式', () => {
    expect(parseRich('速度为 $v=\\frac{s}{t}$，方向沿斜面')).toEqual([
      { kind: 'text', text: '速度为 ' },
      { kind: 'math', tex: 'v=\\frac{s}{t}', display: false },
      { kind: 'text', text: '，方向沿斜面' },
    ]);
  });

  it('块级公式可跨行', () => {
    const segments = parseRich('$$\n a &= b \\\\\n c &= d\n$$');
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: 'math', display: true });
  });

  it('公式里的反斜杠原样保留', () => {
    expect(parseRich('$\\dfrac{1}{x}$')[0]).toEqual({ kind: 'math', tex: '\\dfrac{1}{x}', display: false });
  });

  it('公式里允许 \\$ 转义，不会提前收尾', () => {
    expect(parseRich('$\\$5$')[0]).toEqual({ kind: 'math', tex: '\\$5', display: false });
  });

  it('货币写法不被误判', () => {
    const input = '价格从 $5 到 $10，注意单位';
    expect(parseRich(input)).toEqual([{ kind: 'text', text: input }]);
  });

  it('结束符后跟数字不识别（$x$2）', () => {
    expect(parseRich('$x$2')).toEqual([{ kind: 'text', text: '$x$2' }]);
  });

  it('未闭合的 $ 原样保留', () => {
    expect(parseRich('这里漏了一个 $x')).toEqual([{ kind: 'text', text: '这里漏了一个 $x' }]);
  });

  it('行内公式不能跨行', () => {
    expect(parseRich('$a\nb$')).toEqual([{ kind: 'text', text: '$a\nb$' }]);
  });

  it('空公式当文本', () => {
    expect(parseRich('$$$$')).toEqual([{ kind: 'text', text: '$$$$' }]);
  });

  it('单个独立的 $ 不消费后面的内容', () => {
    expect(text('单价 $ 元')[0]).toMatchObject({ text: '单价 $ 元' });
  });
});

describe('parseRich · 图片', () => {
  const url = 'https://img.example.com/q/1/a.webp';

  it('最短形式', () => {
    expect(parseRich(`[!image:${url}]`)).toEqual([{ kind: 'image', src: url, alt: '', thumb: '' }]);
  });

  it('三段形式', () => {
    expect(parseRich(`[!image:${url}|受力图|https://img.example.com/q/1/t.webp]`)).toEqual([
      { kind: 'image', src: url, alt: '受力图', thumb: 'https://img.example.com/q/1/t.webp' },
    ]);
  });

  it('非 https 地址原样保留', () => {
    const input = '[!image:http://img.example.com/a.png]';
    expect(parseRich(input)).toEqual([{ kind: 'text', text: input }]);
  });

  it('javascript: 被拒绝', () => {
    const input = '[!image:javascript:alert(1)]';
    expect(parseRich(input)).toEqual([{ kind: 'text', text: input }]);
  });

  it('缺少右括号时原样保留', () => {
    const input = `[!image:${url}`;
    expect(parseRich(input)).toEqual([{ kind: 'text', text: input }]);
  });

  it('thumb 非法时退化为空串，不影响主图', () => {
    expect(parseRich(`[!image:${url}|图|ftp://x/a.png]`)[0]).toMatchObject({ src: url, thumb: '' });
  });

  it('alt 超长截断', () => {
    const alt = '图'.repeat(RICH_LIMITS.alt + 20);
    expect(parseRich(`[!image:${url}|${alt}]`)[0]).toMatchObject({ alt: '图'.repeat(RICH_LIMITS.alt) });
  });

  it('超过数量上限后按文本显示', () => {
    const token = `[!image:${url}]`;
    const segments = parseRich(token.repeat(RICH_LIMITS.images + 1));
    expect(segments.filter((segment) => segment.kind === 'image')).toHaveLength(RICH_LIMITS.images);
    expect(segments.at(-1)).toMatchObject({ kind: 'text', text: token });
  });
});

describe('parseRich · 转义', () => {
  it('\\[ 让图片 token 变成字面量', () => {
    expect(parseRich(`\\[!image:https://a.com/x.png]`)).toEqual([
      { kind: 'text', text: '[!image:https://a.com/x.png]' },
    ]);
  });

  it('\\$ 输出字面美元符', () => {
    expect(parseRich('\\$5')).toEqual([{ kind: 'text', text: '$5' }]);
  });
});

describe('plainRich', () => {
  it('图片占位、行内公式保留源码、块级公式占位', () => {
    const input = '看图 [!image:https://a.com/x.png|图] 与 $x^2$，以及\n$$y=1$$';
    expect(plainRich(input)).toBe('看图 ［图］ 与 $x^2$，以及\n［式］');
  });

  it('纯文本原样返回', () => {
    expect(plainRich('普通题干')).toBe('普通题干');
  });
});

describe('hasMath', () => {
  it('只对公式段为真', () => {
    expect(hasMath(parseRich('$x$'))).toBe(true);
    expect(hasMath(parseRich('[!image:https://a.com/x.png]'))).toBe(false);
    expect(hasMath(parseRich('纯文字'))).toBe(false);
  });
});

describe('hasRich', () => {
  it('有图片或公式才为真', () => {
    expect(hasRich('$x$')).toBe(true);
    expect(hasRich('[!image:https://a.com/x.png]')).toBe(true);
    expect(hasRich('纯文字')).toBe(false);
    expect(hasRich('价格 $5 到 $10')).toBe(false);
  });
});

describe('insertRich', () => {
  it('图片 token 插入后选中地址段', () => {
    const result = insertRich('求加速度。', 5, 5, 'image');
    expect(result.value).toBe('求加速度。[!image:https://|图注]');
    expect(result.value.slice(result.start, result.end)).toBe('https://');
    // 地址没填完时是非法 token，按原文显示（预览里看得见，不会静默丢内容）
    expect(parseRich(result.value)).toEqual([{ kind: 'text', text: '求加速度。[!image:https://|图注]' }]);
    const filled = result.value.slice(0, result.start) + 'https://img.example.com/a.png' + result.value.slice(result.end);
    expect(parseRich(filled)[1]).toEqual({ kind: 'image', src: 'https://img.example.com/a.png', alt: '图注', thumb: '' });
  });

  it('行内公式替换选中文字', () => {
    const result = insertRich('速度为 v，方向向上', 4, 5, 'inline');
    expect(result.value).toBe('速度为 $x^2$，方向向上');
    expect(result.value.slice(result.start, result.end)).toBe('x^2');
  });

  it('块级公式在自己一行时补换行', () => {
    const result = insertRich('求加速度。', 5, 5, 'block');
    expect(result.value).toBe('求加速度。\n$$\n\\frac{a}{b}\n$$');
    expect(parseRich(result.value).some((segment) => segment.kind === 'math' && segment.display)).toBe(true);
  });

  it('块级公式夹在句中时前后都补换行', () => {
    const result = insertRich('前面后面', 2, 2, 'block');
    expect(result.value).toBe('前面\n$$\n\\frac{a}{b}\n$$\n后面');
  });

  it('光标越界不抛错', () => {
    expect(insertRich('abc', 99, 120, 'inline').value).toBe('abc$x^2$');
    expect(insertRich('', 0, 0, 'inline').value).toBe('$x^2$');
  });
});

describe('normalizeMathDelimiters', () => {
  it('\\(…\\) 换成行内 $…$', () => {
    expect(normalizeMathDelimiters('速度为 \\(v=\\frac{s}{t}\\)，求时间')).toBe('速度为 $v=\\frac{s}{t}$，求时间');
  });

  it('\\[…\\] 换成块级 $$…$$ 并独占两行', () => {
    expect(normalizeMathDelimiters('求值：\\[\\frac{a}{b}\\]')).toBe('求值：$$\n\\frac{a}{b}\n$$');
  });

  it('没有定界符时原样返回同一份字符串', () => {
    const plain = '普通题干 $x$ 已经合规';
    expect(normalizeMathDelimiters(plain)).toBe(plain);
  });

  it('未闭合的 \\( 不处理', () => {
    expect(normalizeMathDelimiters('bad \\(x')).toBe('bad \\(x');
  });
});

describe('lintRich · 导入自检', () => {
  const messages = (input: string) => lintRich(input).map((issue) => issue.message);

  it('纯文本没有提醒', () => {
    expect(lintRich('如图，求 $a^2+b^2$ 的值')).toEqual([]);
  });

  it('合法图片与公式不报', () => {
    expect(lintRich('[!image:https://cdn.example.com/a.webp|示意图] $$x=\\frac{1}{2}$$')).toEqual([]);
  });

  it('http 图片 token 原样留在文本里 → 提醒', () => {
    const list = messages('[!image:http://cdn.example.com/a.webp]');
    expect(list).toHaveLength(1);
    expect(list[0]).toContain('图片 token');
  });

  it('大小写写错也算没识别', () => {
    expect(messages('[!Image:https://cdn.example.com/a.webp]')[0]).toContain('图片 token');
  });

  it('转义后的 token 是字面量，不报', () => {
    expect(messages('写法是 \\[!image:http://cdn.example.com/a.webp]')).toEqual([]);
  });

  it('花括号不成对', () => {
    expect(messages('$\\frac{a}{b$')).toEqual(['公式里的花括号不成对：\\frac{a}{b']);
  });

  it('\\left 与 \\right 数量不一致', () => {
    expect(messages('$\\left( x+y$')).toEqual(['\\left 与 \\right 数量不一致（1 : 0）：\\left( x+y']);
  });

  it('\\leftarrow 不算 \\left', () => {
    expect(messages('$A \\leftarrow B$')).toEqual([]);
  });

  it('\\begin 与 \\end 不成对', () => {
    expect(messages('$$\\begin{aligned} x=1 $$')).toEqual(['\\begin 与 \\end 不成对（aligned / 无）：\\begin{aligned} x=1']);
  });

  it('外来定界符给迁移提示', () => {
    expect(messages('\\[x+y\\]')[0]).toContain('只认 $$…$$');
    expect(messages('\\(x+y\\)')[0]).toContain('只认 $…$');
  });

  it('未闭合的 $$ 会留在文本里', () => {
    expect(messages('求值：$$x+1')).toEqual(['有未闭合的块级公式：$$ 必须成对，且中间不能是空的']);
  });

  it('field 会带到结果里，方便定位选项', () => {
    expect(lintRich('$x_{1$', '选项 B')[0]?.field).toBe('选项 B');
  });
});
