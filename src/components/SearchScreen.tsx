import React, { useMemo, useState } from 'react';
import { Search, MessageSquare, Presentation, PlayCircle, X } from 'lucide-react';
import { Course, SearchFilter } from '../types';
import { formatDuration } from '../utils/hlsParser';

interface SearchScreenProps {
  courses: Course[];
  onJumpToLecture: (lectureId: string, timestampSec: number) => void;
}

interface SearchHit {
  id: string;
  type: 'chat' | 'slides' | 'lectures';
  courseCode: string;
  courseTitle: string;
  lectureId: string;
  lectureTitle: string;
  timestampSec: number;
  snippet: string;
  meta: string;
}

const SUGGESTIONS = ['Laplace', 'Bode plot', 'transformer', 'PID', 'exam', 'Nyquist'];

const FILTERS: Array<{ id: SearchFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'chat', label: 'Chat Messages' },
  { id: 'slides', label: 'Slide Topics' },
  { id: 'lectures', label: 'Lectures' },
];

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark
        key={idx}
        className="rounded px-0.5 bg-amber-200 text-slate-900 dark:bg-amber-400/30 dark:text-amber-200 font-medium"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const SearchScreen: React.FC<SearchScreenProps> = ({ courses, onJumpToLecture }) => {
  const [query, setQuery] = useState('Laplace');
  const [filter, setFilter] = useState<SearchFilter>('all');

  const hits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: SearchHit[] = [];

    for (const course of courses) {
      for (const lecture of course.lectures) {
        if (filter === 'all' || filter === 'lectures') {
          const lecBlob = `${course.code} ${course.title} ${lecture.title} ${lecture.instructorNote} ${lecture.topicTags.join(' ')}`.toLowerCase();
          if (lecBlob.includes(q)) {
            results.push({
              id: `lec-${lecture.id}`,
              type: 'lectures',
              courseCode: course.code,
              courseTitle: course.title,
              lectureId: lecture.id,
              lectureTitle: lecture.title,
              timestampSec: 0,
              snippet: lecture.instructorNote,
              meta: `Lecture ${lecture.number} · ${formatDuration(lecture.durationSec)}`,
            });
          }
        }

        if (filter === 'all' || filter === 'slides') {
          for (const slide of lecture.slides) {
            const slideBlob = `${slide.title} ${slide.equation} ${slide.bullets.join(' ')}`.toLowerCase();
            if (slideBlob.includes(q)) {
              results.push({
                id: slide.id,
                type: 'slides',
                courseCode: course.code,
                courseTitle: course.title,
                lectureId: lecture.id,
                lectureTitle: lecture.title,
                timestampSec: slide.timestampSec,
                snippet: `${slide.title} — ${slide.equation}`,
                meta: `Slide ${slide.pageNumber}`,
              });
            }
          }
        }

        if (filter === 'all' || filter === 'chat') {
          for (const msg of lecture.chatLog) {
            const chatBlob = `${msg.author} ${msg.text}`.toLowerCase();
            if (chatBlob.includes(q)) {
              results.push({
                id: msg.id,
                type: 'chat',
                courseCode: course.code,
                courseTitle: course.title,
                lectureId: lecture.id,
                lectureTitle: lecture.title,
                timestampSec: msg.timestampSec,
                snippet: msg.text,
                meta: `${msg.author}${msg.role !== 'student' ? ` (${msg.role === 'professor' ? 'Prof' : 'TA'})` : ''}`,
              });
            }
          }
        }
      }
    }
    return results;
  }, [courses, query, filter]);

  return (
    <div className="space-y-5">
      {/* Search Header */}
      <div className="rounded-3xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
        <div>
          <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
            Cross-Semester Search
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Full-text index across all 4 courses, 16 lectures, Backpack slides, and classroom chat logs.
          </p>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search equations, chat Q&A, exam hints, topics..."
            aria-label="Search across semester"
            className="w-full min-h-[46px] pl-10 pr-10 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Sample Suggestions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Try:</span>
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setQuery(s)}
              className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                query.toLowerCase() === s.toLowerCase()
                  ? 'bg-teal-600 text-white border-teal-600'
                  : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white dark:bg-[#12192B] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Results List */}
      <div className="space-y-3">
        {!query.trim() ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Enter a keyword above or tap a quick suggestion to search across lectures, slides, and chat transcripts.
          </div>
        ) : hits.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No matches found for <strong>&ldquo;{query}&rdquo;</strong> in this filter.
          </div>
        ) : (
          <>
            <div className="text-xs text-slate-500 dark:text-slate-400 px-1 tabular-nums">
              {hits.length} match{hits.length === 1 ? '' : 'es'} across semester index
            </div>
            {hits.map((hit) => (
              <div
                key={hit.id}
                className="rounded-2xl bg-white dark:bg-[#12192B] border border-slate-200/80 dark:border-slate-800 p-4 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-indigo-700 dark:text-indigo-300">{hit.courseCode}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        {hit.type === 'chat' && <MessageSquare className="w-3 h-3 text-teal-600 dark:text-teal-400" />}
                        {hit.type === 'slides' && <Presentation className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />}
                        {hit.type === 'lectures' && <PlayCircle className="w-3 h-3 text-sky-600 dark:text-sky-400" />}
                        {hit.type === 'chat' ? 'Chat' : hit.type === 'slides' ? 'Slide' : 'Lecture'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{hit.meta}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                      {highlightText(hit.lectureTitle, query)}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                      {highlightText(hit.snippet, query)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onJumpToLecture(hit.lectureId, hit.timestampSec)}
                    className="min-h-[36px] px-3 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-xs font-mono font-semibold tabular-nums hover:bg-teal-100 dark:hover:bg-teal-900/60 transition-colors shrink-0"
                  >
                    {formatDuration(hit.timestampSec)}
                  </button>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
};
