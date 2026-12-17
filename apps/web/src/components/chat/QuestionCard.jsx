import { useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

// The assistant asked the user to choose (the Workspace's `ask_user`). The user picks an option
// or types their own, and Send answer posts it as their next message:
//   "<question>: <answer>"   one line per question, multi-select answers joined with ", ".
export function formatAnswers(questions, picks, others) {
  return questions
    .map((q, i) => {
      const typed = (others[i] || '').trim();
      const chosen = [...(picks[i] || []), ...(typed ? [typed] : [])];
      return `${q.question}: ${chosen.join(', ')}`;
    })
    .join('\n');
}

// The reverse of formatAnswers, so an answered card (including one reopened from history) can show
// what was chosen: for each question find its "<question>: <answer>" line, mark the options named in
// it, and treat whatever is left over as the user's own typed answer.
export function parseAnswer(questions, text) {
  const lines = String(text || '').split('\n');
  const picks = [];
  const others = [];
  questions.forEach((q) => {
    const prefix = `${q.question}: `;
    const line = lines.find((l) => l.startsWith(prefix));
    let rest = line ? line.slice(prefix.length) : '';
    const chosen = [];
    [...q.options].sort((a, b) => b.length - a.length).forEach((option) => {
      const padded = `, ${rest}, `;
      const at = padded.indexOf(`, ${option}, `);
      if (at !== -1) {
        chosen.push(option);
        rest = (padded.slice(0, at) + padded.slice(at + option.length + 2)).slice(2, -2);
      }
    });
    picks.push(q.options.filter((o) => chosen.includes(o)));
    others.push(rest.replace(/^, |, $/g, '').trim());
  });
  return { picks, others };
}

export default function QuestionCard({ questions, answered = false, answer, disabled = false, onSubmit }) {
  const initial = answered && answer ? parseAnswer(questions, answer) : null;
  const [picks, setPicks] = useState(() => initial?.picks || questions.map(() => []));
  const [others, setOthers] = useState(() => initial?.others || questions.map(() => ''));
  const [sent, setSent] = useState(false);

  const locked = answered || sent;
  const complete = questions.every((_, i) => picks[i].length > 0 || others[i].trim() !== '');

  const setAt = (arr, i, value) => arr.map((v, j) => (j === i ? value : v));

  const pick = (i, option, multi) => {
    if (locked) return;
    setPicks((p) => setAt(p, i, multi
      ? (p[i].includes(option) ? p[i].filter((o) => o !== option) : [...p[i], option])
      : [option]));
    if (!multi) setOthers((o) => setAt(o, i, '')); // a pick replaces typed text for single choice
  };

  const type = (i, value, multi) => {
    if (locked) return;
    setOthers((o) => setAt(o, i, value));
    if (!multi && value.trim() !== '') setPicks((p) => setAt(p, i, [])); // typing replaces a pick
  };

  // Lock the card while the answer goes out; if the send fails (onSubmit resolves false or
  // rejects) unlock it so the user can try again.
  const submit = async () => {
    if (locked || disabled || !complete) return;
    setSent(true);
    try {
      if ((await onSubmit(formatAnswers(questions, picks, others))) === false) setSent(false);
    } catch {
      setSent(false);
    }
  };

  return (
    <div className="mt-3 space-y-5 rounded-xl border border-primary/30 bg-primary/5 p-4" data-testid="question-card">
      {questions.map((q, i) => {
        const multi = q.multi_select === true;
        return (
          <div key={i} role={multi ? 'group' : 'radiogroup'} aria-label={q.question}>
            <div className="text-sm font-medium">{q.question}</div>
            {multi && <div className="mt-0.5 text-xs text-muted-foreground">Choose any that apply</div>}
            <div className="mt-2 flex flex-wrap gap-2">
              {q.options.map((option) => {
                const checked = picks[i].includes(option);
                return (
                  <button
                    key={option}
                    type="button"
                    role={multi ? 'checkbox' : 'radio'}
                    aria-checked={checked}
                    disabled={locked}
                    onClick={() => pick(i, option, multi)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition-colors',
                      checked
                        ? 'border-primary bg-primary/15 text-foreground'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                      locked && 'cursor-default opacity-70',
                    )}
                  >
                    {checked && <Check className="h-3.5 w-3.5 text-primary" />}
                    {option}
                  </button>
                );
              })}
            </div>
            <Input
              value={others[i]}
              onChange={(e) => type(i, e.target.value, multi)}
              disabled={locked}
              placeholder="Or type something else…"
              aria-label={`Your own answer to: ${q.question}`}
              className="mt-2 h-9 max-w-md text-sm"
            />
          </div>
        );
      })}
      <div className="flex items-center gap-3">
        {locked ? (
          <span className="text-xs text-muted-foreground">Answered</span>
        ) : (
          <Button size="sm" onClick={submit} disabled={disabled || !complete}>
            Send answer
          </Button>
        )}
      </div>
    </div>
  );
}
