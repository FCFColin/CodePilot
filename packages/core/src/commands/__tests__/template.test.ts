// commands/template 单测 (Task 2.6)
// 覆盖 parseFrontmatter（YAML frontmatter 解析）+ expandInlineCommands（!`cmd` 展开）。
import { describe, it, expect } from 'bun:test';
import { Effect } from 'effect';
import { parseFrontmatter, expandInlineCommands } from '../template';

describe('parseFrontmatter', () => {
  it('解析 YAML frontmatter', () => {
    const tpl = '---\nname: init\ndescription: 初始化项目\nhidden: true\n---\n这是正文';
    const { frontmatter, body } = parseFrontmatter(tpl);
    expect(frontmatter.name).toBe('init');
    expect(frontmatter.description).toBe('初始化项目');
    expect(frontmatter.hidden).toBe(true);
    expect(body).toBe('这是正文');
  });

  it('无 frontmatter 时返回空对象 + 原文', () => {
    const text = '纯正文无 frontmatter';
    const { frontmatter, body } = parseFrontmatter(text);
    expect(frontmatter).toEqual({});
    expect(body).toBe(text);
  });

  it('解析数字与引号字符串', () => {
    const tpl = '---\nport: 8080\nquoted: "hello world"\n---\nbody';
    const { frontmatter } = parseFrontmatter(tpl);
    expect(frontmatter.port).toBe(8080);
    expect(frontmatter.quoted).toBe('hello world');
  });
});

describe('expandInlineCommands', () => {
  it('展开 !`echo hello` 内联命令', async () => {
    const result = await Effect.runPromise(
      expandInlineCommands('prefix !`echo hello` suffix', (cmd) => Effect.succeed(`ran:${cmd}`)),
    );
    expect(result).toBe('prefix ran:echo hello suffix');
  });

  it('无内联命令时原样返回', async () => {
    const result = await Effect.runPromise(
      expandInlineCommands('no commands here', () => Effect.succeed('')),
    );
    expect(result).toBe('no commands here');
  });

  it('多个内联命令依次展开', async () => {
    const result = await Effect.runPromise(
      expandInlineCommands('!`a` and !`b`', (cmd) => Effect.succeed(cmd.toUpperCase())),
    );
    expect(result).toBe('A and B');
  });

  it('runCommand 失败时传播错误', async () => {
    class CmdError extends Error {
      readonly _tag = 'CmdError';
      constructor(readonly cmd: string) {
        super(`cmd failed: ${cmd}`);
      }
    }
    const result = await Effect.runPromise(
      Effect.either(
        expandInlineCommands(
          'x !`bad` y',
          (cmd): Effect.Effect<string, CmdError> => Effect.fail(new CmdError(cmd)),
        ),
      ),
    );
    expect(result._tag).toBe('Left');
    if (result._tag === 'Left') {
      expect(result.left).toBeInstanceOf(CmdError);
    }
  });
});
