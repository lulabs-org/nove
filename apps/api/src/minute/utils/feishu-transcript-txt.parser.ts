import { BadRequestException } from '@nestjs/common';

export interface ParsedTranscriptSegment {
  startTimeMs: number;
  endTimeMs: number;
  speakerName: string | null;
  text: string;
}

export interface TxtParseWarning {
  lineNumber: number;
  reason: string;
}

export interface ParsedTxtResult {
  segments: ParsedTranscriptSegment[];
  warnings: TxtParseWarning[];
}

interface PendingSegment {
  lineNumber: number;
  startTimeMs: number;
  endTimeMs: number | null;
  speakerName: string | null;
  lines: string[];
}

const TIMESTAMP_PATTERN =
  '(?:\\d{1,2}:\\d{2}:\\d{2}|\\d{1,2}:\\d{2})(?:\\.\\d{1,3})?';
const RANGE_PATTERN = `(${TIMESTAMP_PATTERN})(?:\\s*[-~–—]\\s*(${TIMESTAMP_PATTERN}))?`;

// Format A (two-line Feishu export): "张三 00:01:23" / "张三 00:01:23 - 00:01:45" / "张三 [00:01:23]"
const TWO_LINE_HEADER_RE = new RegExp(
  `^(.+?)\\s+(?:\\[|\\(|（)?${RANGE_PATTERN}(?:\\]|\\)|）)?$`,
);

// Format B (single-line speaker first): "张三(00:01:23): 你好" / "张三 00:01:23: 你好"
const SINGLE_LINE_SPEAKER_FIRST_RE = new RegExp(
  `^(.+?)\\s*(?:[\\(\\[（]\\s*${RANGE_PATTERN}\\s*[\\)\\]）]\\s*[:：]|\\s+${RANGE_PATTERN}\\s*(?:：|:(?!\\d)))\\s*(.*)$`,
);

// Format C (single-line timestamp first): "[00:01:23] 张三: 你好" / "00:01:23 张三：你好"
const SINGLE_LINE_TIME_FIRST_RE = new RegExp(
  `^(?:\\[|\\(|（)?${RANGE_PATTERN}(?:\\]|\\)|）)?\\s+(.+?)\\s*[:：]\\s*(.*)$`,
);

// Format D (timestamp only): "[00:01:23] 你好" or "00:01:23"
const TIME_ONLY_HEADER_RE = new RegExp(
  `^(?:\\[|\\(|（)?${RANGE_PATTERN}(?:\\]|\\)|）)?(?:\\s+(.+))?$`,
);

export function parseTimestampToMs(raw: string): number | null {
  const trimmed = raw.trim();
  const [mainPart, msPart] = trimmed.split('.');
  const parts = mainPart.split(':').map((part) => Number(part));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) {
    return null;
  }

  let hours = 0;
  let minutes = 0;
  let seconds = 0;

  if (parts.length === 2) {
    [minutes, seconds] = parts;
    if (seconds >= 60) return null;
  } else if (parts.length === 3) {
    [hours, minutes, seconds] = parts;
    if (minutes >= 60 || seconds >= 60) return null;
  } else {
    return null;
  }

  const ms = msPart ? Number(msPart.padEnd(3, '0').slice(0, 3)) : 0;
  if (!Number.isInteger(ms) || ms < 0) return null;

  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
}

function cleanSpeakerName(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/[:：]+$/, '')
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, 100);
}

function matchHeaderLine(line: string): {
  startRaw: string;
  endRaw?: string;
  speakerName: string | null;
  inlineText?: string;
} | null {
  let match = SINGLE_LINE_TIME_FIRST_RE.exec(line);
  if (match) {
    return {
      startRaw: match[1],
      endRaw: match[2],
      speakerName: cleanSpeakerName(match[3]),
      inlineText: match[4]?.trim() ?? '',
    };
  }

  match = TWO_LINE_HEADER_RE.exec(line);
  if (match) {
    return {
      startRaw: match[2],
      endRaw: match[3],
      speakerName: cleanSpeakerName(match[1]),
    };
  }

  match = SINGLE_LINE_SPEAKER_FIRST_RE.exec(line);
  if (match) {
    const startRaw = match[2] ?? match[4];
    const endRaw = match[3] ?? match[5];
    return {
      startRaw,
      endRaw,
      speakerName: cleanSpeakerName(match[1]),
      inlineText: match[6]?.trim() ?? '',
    };
  }

  match = TIME_ONLY_HEADER_RE.exec(line);
  if (match) {
    return {
      startRaw: match[1],
      endRaw: match[2],
      speakerName: null,
      inlineText: match[3]?.trim(),
    };
  }

  return null;
}

// Official Feishu Minutes TXT export section marker before transcript lines
const FEISHU_TRANSCRIPT_SECTION_MARKER_RE =
  /^(?:文字记录|Transcript)\s*[:：]$/i;

/**
 * 解析飞书妙记导出的 TXT 逐字稿。
 * 原则：自动识别飞书官方导出头部（如日期/时长、关键词、文字记录: 分隔行），
 * 正文区不静默丢失时间戳，不把未确认的说话人绑定为本地用户。
 */
export function parseFeishuTranscriptTxt(
  rawText: string,
  options: { allowPartialTxtParse?: boolean } = {},
): ParsedTxtResult {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const warnings: TxtParseWarning[] = [];
  const pending: PendingSegment[] = [];
  let current: PendingSegment | null = null;

  // 如果存在飞书官方导出头部的「文字记录: / Transcript:」分隔行，跳过该行之前的日期/关键词等元信息
  let startIndex = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (FEISHU_TRANSCRIPT_SECTION_MARKER_RE.test(trimmed)) {
      startIndex = i + 1;
      break;
    }
    if (matchHeaderLine(trimmed)) {
      break;
    }
  }

  for (let i = startIndex; i < lines.length; i++) {
    const lineNumber = i + 1;
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    const header = matchHeaderLine(trimmed);
    if (header) {
      const startTimeMs = parseTimestampToMs(header.startRaw);
      const endTimeMs = header.endRaw
        ? parseTimestampToMs(header.endRaw)
        : null;

      if (startTimeMs === null || (header.endRaw && endTimeMs === null)) {
        warnings.push({
          lineNumber,
          reason: '时间戳格式非法，无法解析该片段时间',
        });
        continue;
      }

      if (endTimeMs !== null && endTimeMs < startTimeMs) {
        warnings.push({
          lineNumber,
          reason: '结束时间早于开始时间',
        });
        continue;
      }

      current = {
        lineNumber,
        startTimeMs,
        endTimeMs,
        speakerName: header.speakerName,
        lines: header.inlineText ? [header.inlineText] : [],
      };
      pending.push(current);
      continue;
    }

    if (!current) {
      warnings.push({
        lineNumber,
        reason: '缺少时间戳头部，无法确定该行所属时间片段',
      });
      continue;
    }

    current.lines.push(trimmed);
  }

  const segments: ParsedTranscriptSegment[] = [];
  for (let i = 0; i < pending.length; i++) {
    const item = pending[i];
    const text = item.lines.join('\n').trim();
    if (!text) {
      warnings.push({
        lineNumber: item.lineNumber,
        reason: '该时间戳片段缺少文本内容',
      });
      continue;
    }

    const next = pending[i + 1];
    const inferredEnd =
      item.endTimeMs ??
      (next && next.startTimeMs >= item.startTimeMs
        ? next.startTimeMs
        : item.startTimeMs);

    segments.push({
      startTimeMs: item.startTimeMs,
      endTimeMs: inferredEnd,
      speakerName: item.speakerName,
      text,
    });
  }

  if (segments.length === 0) {
    throw new BadRequestException(
      '无法从 TXT 中解析出带时间戳的转写片段，请提供结构化 segments 或检查 TXT 时间戳格式',
    );
  }

  if (!options.allowPartialTxtParse && warnings.length > 0) {
    const preview = warnings
      .slice(0, 5)
      .map((w) => `第 ${w.lineNumber} 行：${w.reason}`)
      .join('；');
    throw new BadRequestException(
      `TXT 逐字稿解析发现 ${warnings.length} 处异常（${preview}）。请修正格式，或在确认可接受告警时显式设置 allowPartialTxtParse=true`,
    );
  }

  return { segments, warnings };
}
