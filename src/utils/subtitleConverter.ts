import { ChatMessage, Course, Lecture } from '../types';

function pad(n: number, len = 2): string {
  return String(n).padStart(len, '0');
}

function formatSubtitleTime(totalSeconds: number, separator: ',' | '.'): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}${separator}000`;
}

export function chatToSrt(messages: ChatMessage[]): string {
  const sorted = [...messages].sort((a, b) => a.timestampSec - b.timestampSec);
  return sorted
    .map((msg, idx) => {
      const nextTime = sorted[idx + 1]?.timestampSec;
      const endSec = nextTime ? Math.min(nextTime - 1, msg.timestampSec + 14) : msg.timestampSec + 12;
      const safeEnd = Math.max(msg.timestampSec + 4, endSec);
      const prefix = msg.role === 'professor' ? '[Prof] ' : msg.role === 'ta' ? '[TA] ' : '';
      return [
        String(idx + 1),
        `${formatSubtitleTime(msg.timestampSec, ',')} --> ${formatSubtitleTime(safeEnd, ',')}`,
        `${prefix}${msg.author}: ${msg.text}`,
      ].join('\n');
    })
    .join('\n\n');
}

export function chatToVtt(messages: ChatMessage[], lectureTitle?: string): string {
  const sorted = [...messages].sort((a, b) => a.timestampSec - b.timestampSec);
  const header = lectureTitle ? `WEBVTT - ${lectureTitle}\n\n` : 'WEBVTT\n\n';
  const body = sorted
    .map((msg, idx) => {
      const nextTime = sorted[idx + 1]?.timestampSec;
      const endSec = nextTime ? Math.min(nextTime - 1, msg.timestampSec + 14) : msg.timestampSec + 12;
      const safeEnd = Math.max(msg.timestampSec + 4, endSec);
      const prefix = msg.role === 'professor' ? '[Prof] ' : msg.role === 'ta' ? '[TA] ' : '';
      return [
        String(idx + 1),
        `${formatSubtitleTime(msg.timestampSec, '.')} --> ${formatSubtitleTime(safeEnd, '.')}`,
        `<v ${msg.author}>${prefix}${msg.text}`,
      ].join('\n');
    })
    .join('\n\n');
  return header + body;
}

export function lectureToMarkdownSummary(course: Course, lecture: Lecture): string {
  const slidesSection = lecture.slides
    .map((s) => {
      const bullets = s.bullets.map((b) => `  - ${b}`).join('\n');
      return `### Slide ${s.pageNumber}: ${s.title} (${formatSubtitleTime(s.timestampSec, ':'.replace(':', ',') as ',' ).slice(0, 8)})\n\nFormula: \`${s.equation}\`\n\n${bullets}`;
    })
    .join('\n\n');

  const chatHighlights = lecture.chatLog
    .slice(0, 12)
    .map((c) => `- **${formatMmSs(c.timestampSec)}** — ${c.author} (${c.role}): ${c.text}`)
    .join('\n');

  return [
    `# ${course.code}: ${lecture.title}`,
    '',
    `- **Course:** ${course.title} (${course.semester})`,
    `- **Instructor:** ${course.instructor}`,
    `- **Date:** ${lecture.date}`,
    `- **Duration:** ${Math.round(lecture.durationSec / 60)} min`,
    `- **Dual View:** ${lecture.hasDualView ? 'Regular + Board/Flipped' : 'Single Camera'}`,
    '',
    '## Backpack Slide Deck Summary',
    '',
    slidesSection,
    '',
    '## Classroom Chat Highlights',
    '',
    chatHighlights,
    '',
    '---',
    '*Exported offline from imaprtusd dd downlaoder (GPL-3.0 personal archival prototype).*',
  ].join('\n');
}

export function lectureToPrintableHtml(course: Course, lecture: Lecture): string {
  const slidesHtml = lecture.slides
    .map(
      (s) => `
      <div style="border:1px solid #cbd5e1;border-radius:12px;padding:16px;margin-bottom:14px;page-break-inside:avoid;">
        <div style="font-size:12px;color:#475569;margin-bottom:4px;">Slide ${s.pageNumber} · ${formatMmSs(s.timestampSec)}</div>
        <h3 style="margin:0 0 8px 0;font-size:16px;color:#0f172a;">${escapeHtml(s.title)}</h3>
        <div style="background:#f1f5f9;padding:8px 12px;border-radius:8px;font-family:monospace;font-size:13px;margin-bottom:10px;">${escapeHtml(s.equation)}</div>
        <ul style="margin:0;padding-left:18px;font-size:13px;color:#334155;">
          ${s.bullets.map((b) => `<li style="margin-bottom:4px;">${escapeHtml(b)}</li>`).join('')}
        </ul>
      </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(course.code)} — ${escapeHtml(lecture.title)}</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:32px auto;padding:0 20px;color:#0f172a;line-height:1.5;">
  <div style="border-bottom:2px solid #3f51b5;padding-bottom:12px;margin-bottom:20px;">
    <div style="font-size:12px;color:#3f51b5;font-weight:600;">${escapeHtml(course.code)} · ${escapeHtml(course.title)} · ${escapeHtml(course.semester)}</div>
    <h1 style="margin:6px 0 4px 0;font-size:24px;">${escapeHtml(lecture.title)}</h1>
    <div style="font-size:13px;color:#475569;">${escapeHtml(course.instructor)} · ${escapeHtml(lecture.date)} · ${Math.round(lecture.durationSec / 60)} min</div>
  </div>
  <h2 style="font-size:16px;margin-bottom:12px;">Backpack Slide Deck</h2>
  ${slidesHtml}
  <footer style="margin-top:28px;font-size:11px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:10px;">
    Generated offline by imaprtusd dd downlaoder for personal study review.
  </footer>
</body>
</html>`;
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  return `${pad(Math.floor(safe / 60))}:${pad(safe % 60)}`;
}

export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
