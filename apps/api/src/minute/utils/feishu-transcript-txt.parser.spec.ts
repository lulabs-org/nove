import { BadRequestException } from '@nestjs/common';
import {
  parseFeishuTranscriptTxt,
  parseTimestampToMs,
} from './feishu-transcript-txt.parser';

describe('feishu-transcript-txt.parser', () => {
  it('parses mm:ss, hh:mm:ss, and fractional timestamps to milliseconds', () => {
    expect(parseTimestampToMs('00:00')).toBe(0);
    expect(parseTimestampToMs('01:23')).toBe(83_000);
    expect(parseTimestampToMs('01:02:03')).toBe(3_723_000);
    expect(parseTimestampToMs('00:01:02.5')).toBe(62_500);
    expect(parseTimestampToMs('00:61')).toBeNull();
    expect(parseTimestampToMs('invalid')).toBeNull();
  });

  it('parses standard two-line Feishu Minutes TXT export and infers end times', () => {
    const txt = [
      '\uFEFF张三 00:00:05',
      '大家好，今天同步一下飞书妙记导入方案。',
      '补充一句细节。',
      '',
      '李四 00:01:10',
      '好的，我来核对会议时间校验。',
    ].join('\r\n');

    const result = parseFeishuTranscriptTxt(txt);
    expect(result.warnings).toEqual([]);
    expect(result.segments).toEqual([
      {
        startTimeMs: 5_000,
        endTimeMs: 70_000,
        speakerName: '张三',
        text: '大家好，今天同步一下飞书妙记导入方案。\n补充一句细节。',
      },
      {
        startTimeMs: 70_000,
        endTimeMs: 70_000,
        speakerName: '李四',
        text: '好的，我来核对会议时间校验。',
      },
    ]);
  });

  it('parses single-line speaker-first and time-first formats with explicit ranges', () => {
    const txt = [
      '张三(00:00:10 - 00:00:25): 第一段发言',
      '[00:00:30 - 00:00:45] 李四：第二段发言',
    ].join('\n');

    const result = parseFeishuTranscriptTxt(txt);
    expect(result.warnings).toEqual([]);
    expect(result.segments).toEqual([
      {
        startTimeMs: 10_000,
        endTimeMs: 25_000,
        speakerName: '张三',
        text: '第一段发言',
      },
      {
        startTimeMs: 30_000,
        endTimeMs: 45_000,
        speakerName: '李四',
        text: '第二段发言',
      },
    ]);
  });

  it('parses real Feishu Minutes TXT export with date/duration, keywords, and transcript section header', () => {
    const realExport = [
      '2026年12月11日 下午 8:52|14秒',
      '',
      '关键词:',
      '',
      '',
      '文字记录:',
      '说话人 1 00:01 ',
      '你好，这里是测试，123，可以听到吗？可以听到吗？',
      '',
    ].join('\n');

    const result = parseFeishuTranscriptTxt(realExport);
    expect(result.warnings).toEqual([]);
    expect(result.segments).toEqual([
      {
        startTimeMs: 1_000,
        endTimeMs: 1_000,
        speakerName: '说话人 1',
        text: '你好，这里是测试，123，可以听到吗？可以听到吗？',
      },
    ]);
  });

  it('rejects text with missing leading timestamps by default (strict mode)', () => {
    const txt = [
      '这是一行没有时间戳的开头说明',
      '张三 00:00:10',
      '正文内容',
    ].join('\n');

    expect(() => parseFeishuTranscriptTxt(txt)).toThrow(BadRequestException);

    const partial = parseFeishuTranscriptTxt(txt, {
      allowPartialTxtParse: true,
    });
    expect(partial.segments).toHaveLength(1);
    expect(partial.warnings).toEqual([
      {
        lineNumber: 1,
        reason: '缺少时间戳头部，无法确定该行所属时间片段',
      },
    ]);
  });

  it('rejects plain text with no recognizable timestamps at all', () => {
    expect(() =>
      parseFeishuTranscriptTxt('这是一段纯文本\n完全没有时间戳'),
    ).toThrow(BadRequestException);
  });
});
