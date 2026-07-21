import { describe, it, expect } from 'bun:test';
import { Schema } from 'effect';
import {
  BashInput,
  EditInput,
  FetchInput,
  GlobInput,
  GrepInput,
  ReadInput,
  WriteInput,
} from '../schema';

const decode = <A, I>(schema: Schema.Schema<A, I, never>, input: unknown): A =>
  Schema.decodeUnknownSync(schema)(input);

const expectFail = <A, I>(schema: Schema.Schema<A, I, never>, input: unknown): void => {
  expect(() => Schema.decodeUnknownSync(schema)(input)).toThrow();
};

describe('BashInput', () => {
  it('should decode a minimal valid input', () => {
    const result = decode(BashInput, { command: 'ls' });
    expect(result.command).toBe('ls');
  });

  it('should decode with optional fields', () => {
    const result = decode(BashInput, {
      command: 'ls',
      workdir: '/tmp',
      timeout: 5000,
    });
    expect(result.command).toBe('ls');
    expect(result.workdir).toBe('/tmp');
    expect(result.timeout).toBe(5000);
  });

  it('should fail when command is missing', () => {
    expectFail(BashInput, {});
  });

  it('should fail when command is not a string', () => {
    expectFail(BashInput, { command: 123 });
  });

  it('should fail when timeout is not a positive integer', () => {
    expectFail(BashInput, { command: 'ls', timeout: -100 });
    expectFail(BashInput, { command: 'ls', timeout: 0 });
    expectFail(BashInput, { command: 'ls', timeout: 1.5 });
  });

  it('should fail when timeout exceeds maximum', () => {
    expectFail(BashInput, { command: 'ls', timeout: 700000 });
  });
});

describe('ReadInput', () => {
  it('should decode a minimal valid input', () => {
    const result = decode(ReadInput, { path: '/foo/bar.txt' });
    expect(result.path).toBe('/foo/bar.txt');
  });

  it('should decode with offset and limit', () => {
    const result = decode(ReadInput, {
      path: '/foo/bar.txt',
      offset: 10,
      limit: 100,
    });
    expect(result.offset).toBe(10);
    expect(result.limit).toBe(100);
  });

  it('should fail when path is missing', () => {
    expectFail(ReadInput, {});
  });

  it('should fail when offset is negative', () => {
    expectFail(ReadInput, { path: '/foo', offset: -1 });
  });

  it('should fail when limit exceeds maximum', () => {
    expectFail(ReadInput, { path: '/foo', limit: 10001 });
  });
});

describe('WriteInput', () => {
  it('should decode a valid input', () => {
    const result = decode(WriteInput, {
      path: '/foo.txt',
      content: 'hello',
    });
    expect(result.path).toBe('/foo.txt');
    expect(result.content).toBe('hello');
  });

  it('should fail when content is missing', () => {
    expectFail(WriteInput, { path: '/foo.txt' });
  });

  it('should decode with createDirs option', () => {
    const result = decode(WriteInput, {
      path: '/foo.txt',
      content: 'hello',
      createDirs: false,
    });
    expect(result.createDirs).toBe(false);
  });
});

describe('EditInput', () => {
  it('should decode a valid input', () => {
    const result = decode(EditInput, {
      path: '/foo.txt',
      oldString: 'a',
      newString: 'b',
    });
    expect(result.oldString).toBe('a');
    expect(result.newString).toBe('b');
  });

  it('should fail when oldString is missing', () => {
    expectFail(EditInput, { path: '/foo', newString: 'b' });
  });

  it('should fail when newString is missing', () => {
    expectFail(EditInput, { path: '/foo', oldString: 'a' });
  });

  it('should decode with replaceAll option', () => {
    const result = decode(EditInput, {
      path: '/foo.txt',
      oldString: 'a',
      newString: 'b',
      replaceAll: true,
    });
    expect(result.replaceAll).toBe(true);
  });
});

describe('GlobInput', () => {
  it('should decode a valid input', () => {
    const result = decode(GlobInput, { pattern: '**/*.ts' });
    expect(result.pattern).toBe('**/*.ts');
  });

  it('should fail when pattern is missing', () => {
    expectFail(GlobInput, {});
  });

  it('should decode with optional path and limit', () => {
    const result = decode(GlobInput, {
      pattern: '**/*.ts',
      path: '/src',
      limit: 100,
    });
    expect(result.path).toBe('/src');
    expect(result.limit).toBe(100);
  });
});

describe('GrepInput', () => {
  it('should decode a valid input', () => {
    const result = decode(GrepInput, { pattern: 'TODO' });
    expect(result.pattern).toBe('TODO');
  });

  it('should fail when pattern is missing', () => {
    expectFail(GrepInput, {});
  });

  it('should decode with include filter', () => {
    const result = decode(GrepInput, {
      pattern: 'TODO',
      include: '*.ts',
    });
    expect(result.include).toBe('*.ts');
  });
});

describe('FetchInput', () => {
  it('should decode a valid input with defaults', () => {
    const result = decode(FetchInput, { url: 'https://example.com' });
    expect(result.url).toBe('https://example.com');
  });

  it('should decode with format', () => {
    const result = decode(FetchInput, {
      url: 'https://example.com',
      format: 'text',
    });
    expect(result.format).toBe('text');
  });

  it('should decode with markdown format', () => {
    const result = decode(FetchInput, {
      url: 'https://example.com',
      format: 'markdown',
    });
    expect(result.format).toBe('markdown');
  });

  it('should fail when url is missing', () => {
    expectFail(FetchInput, {});
  });

  it('should fail when format is not a valid literal', () => {
    expectFail(FetchInput, { url: 'https://example.com', format: 'xml' });
  });

  it('should fail when timeout exceeds maximum', () => {
    expectFail(FetchInput, { url: 'https://example.com', timeout: 200 });
  });
});
