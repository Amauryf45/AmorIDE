import { useState } from 'react'
import type { ApprovalDecision, PermissionModeName } from '../../shared/types'
import {
  MODES,
  NO_CHOICE,
  answersOf,
  pick,
  readPlan,
  readQuestions,
  toolSummary,
  type Approval,
  type Choice,
  type PlanView,
  type QuestionView
} from './model'
import { Prose } from './Prose'
import { Kbd } from './ui'
import { buttonClass } from './styles'

type Decide = (decision: ApprovalDecision) => void

/** The frame of anything the thread waits on me for: amber, the one loud colour. */
const CARD = 'approval overflow-hidden rounded-[10px] border-[1.5px] border-need bg-card'
const HEAD = 'flex items-center gap-2.5 bg-need-soft px-3.5 py-2.5 text-need-ink'
const ACTIONS = 'flex flex-wrap items-center gap-2 border-t border-hair px-3.5 pb-3 pt-2.5'

function Diamond(): React.JSX.Element {
  return <span aria-hidden="true" className="inline-block size-2 flex-none rotate-45 bg-need" />
}

/** A question from Claude with its options. The answer goes back as the chosen labels or free text. */
function QuestionCard({
  questions,
  onDecide
}: {
  questions: QuestionView[]
  onDecide: Decide
}): React.JSX.Element {
  const [choices, setChoices] = useState<Choice[]>(() => questions.map(() => NO_CHOICE))
  // The option last pointed at or reached with the keyboard, per question: its preview shows.
  const [looked, setLooked] = useState<(string | undefined)[]>(() => questions.map(() => undefined))
  const look = (index: number, label: string): void =>
    setLooked((current) => current.map((entry, i) => (i === index ? label : entry)))
  const answers = answersOf(questions, choices)
  const change = (index: number, next: Choice): void =>
    setChoices((current) => current.map((choice, i) => (i === index ? next : choice)))

  return (
    <form
      className={`${CARD} question-card`}
      data-testid="question-card"
      onSubmit={(event) => {
        event.preventDefault()
        if (answers) onDecide({ allow: true, answers })
      }}
    >
      <div className={HEAD}>
        <Diamond />
        <strong className="text-[14px] font-semibold">
          {questions.length === 1
            ? 'Claude asks you'
            : `Claude asks you ${questions.length} questions`}
        </strong>
      </div>
      <div className="flex flex-col gap-4 px-3.5 py-3">
        {questions.map((question, index) => {
          const choice = choices[index]
          const type = question.multiSelect ? 'checkbox' : 'radio'
          const withPreview = question.options.filter((option) => option.preview)
          const shown =
            question.options.find((option) => option.label === looked[index]) ??
            question.options.find((option) => option.label === choice.picked[0]) ??
            withPreview[0]
          return (
            <fieldset key={index} className="question m-0 border-0 p-0" data-testid="question">
              <legend className="mb-2 p-0 text-[14px] font-semibold">
                <span className="mr-2 rounded border border-hair px-1.5 py-px text-[11px] font-medium text-quiet">
                  {question.header}
                </span>
                {question.question}
              </legend>
              {question.multiSelect && (
                <p className="m-0 mb-1.5 text-[12px] text-quiet">Choose any number.</p>
              )}
              <div
                className={
                  withPreview.length > 0 ? 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3' : ''
                }
              >
                <div className="flex flex-col gap-1">
                  {question.options.map((option) => (
                    <label
                      key={option.label}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-hair px-3 py-2 hover:border-mark has-[:checked]:border-ink has-[:checked]:bg-track"
                      onMouseEnter={() => look(index, option.label)}
                      onFocus={() => look(index, option.label)}
                    >
                      <input
                        type={type}
                        name={`question-${index}`}
                        checked={choice.picked.includes(option.label)}
                        onChange={() => change(index, pick(question, choice, option.label))}
                        className="mt-0.5 accent-[var(--ink)]"
                      />
                      <span className="flex flex-col">
                        <span className="option-label text-[13.5px] font-medium">
                          {option.label}
                        </span>
                        {option.description && (
                          <span className="text-[12.5px] text-quiet">{option.description}</span>
                        )}
                      </span>
                    </label>
                  ))}
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-hair px-3 py-2 hover:border-mark has-[:checked]:border-ink">
                    <input
                      type={type}
                      name={`question-${index}`}
                      checked={choice.otherOn}
                      onChange={() =>
                        change(
                          index,
                          question.multiSelect
                            ? { ...choice, otherOn: !choice.otherOn }
                            : { ...choice, picked: [], otherOn: true }
                        )
                      }
                      className="mt-1 accent-[var(--ink)]"
                    />
                    <span className="flex flex-1 flex-col gap-1">
                      <span className="option-label text-[13.5px] font-medium">Something else</span>
                      <input
                        type="text"
                        value={choice.other}
                        placeholder="Write your own answer"
                        aria-label={`Your own answer to: ${question.question}`}
                        onChange={(event) =>
                          change(index, {
                            ...choice,
                            picked: question.multiSelect ? choice.picked : [],
                            other: event.target.value,
                            otherOn: true
                          })
                        }
                        className="h-8 rounded-md border border-mark bg-card px-2 text-[13px]"
                      />
                    </span>
                  </label>
                </div>
                {withPreview.length > 0 && (
                  <div
                    className="option-preview min-w-0 rounded-lg border border-hair bg-side p-3"
                    data-testid="option-preview"
                    aria-live="polite"
                  >
                    <div className="mb-1.5 text-[12px] font-semibold text-quiet">
                      {shown?.label}
                    </div>
                    {shown?.preview ? (
                      <Prose text={shown.preview} />
                    ) : (
                      <p className="m-0 text-quiet">Nothing to preview for this option.</p>
                    )}
                  </div>
                )}
              </div>
            </fieldset>
          )
        })}
      </div>
      <div className={ACTIONS}>
        <button
          type="submit"
          className={buttonClass('primary', 'sm')}
          disabled={!answers}
          data-testid="answer-send"
        >
          {questions.length === 1 ? 'Send answer' : 'Send answers'}
        </button>
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          data-testid="answer-skip"
          onClick={() =>
            onDecide({
              allow: false,
              message:
                'The user chose not to answer. Go on without this answer, or ask in plain text.'
            })
          }
        >
          Skip
        </button>
      </div>
    </form>
  )
}

/** A plan proposed in plan mode: shown rendered, approved or sent back with what should change. */
function PlanCard({
  plan,
  modeAfter,
  onDecide
}: {
  plan: PlanView
  modeAfter: PermissionModeName
  onDecide: Decide
}): React.JSX.Element {
  const [feedback, setFeedback] = useState('')
  const [mode, setMode] = useState(modeAfter)
  const wanted = feedback.trim()
  return (
    <div className={`${CARD} plan-card`} data-testid="plan-card">
      <div className={HEAD}>
        <Diamond />
        <strong className="flex-1 text-[14px] font-semibold">Claude proposes a plan</strong>
        {plan.planFilePath && <span className="font-mono text-[12px]">{plan.planFilePath}</span>}
      </div>
      <div className="plan-body max-h-[40vh] overflow-y-auto px-3.5 py-3" data-testid="plan-body">
        <Prose text={plan.plan} />
      </div>
      <label className="flex flex-col gap-1 px-3.5 pb-3 text-[12.5px] text-quiet">
        What should change? Leave empty to approve as it is.
        <textarea
          rows={2}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          data-testid="plan-feedback"
          className="resize-none rounded-lg border border-mark bg-card px-2.5 py-1.5 text-[13.5px] text-ink"
        />
      </label>
      <div className={ACTIONS}>
        <button
          className={buttonClass('primary', 'sm')}
          disabled={wanted !== ''}
          onClick={() => onDecide({ allow: true, mode })}
          data-testid="plan-approve"
        >
          Approve plan
        </button>
        <label className="inline-flex items-center gap-1.5 text-[12.5px] text-quiet">
          then
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as PermissionModeName)}
            disabled={wanted !== ''}
            data-testid="plan-mode"
            className="h-7 rounded-md border border-hair bg-card px-1.5 text-[12.5px] text-ink"
          >
            {MODES.filter((entry) => entry.value !== 'plan').map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        <span className="flex-1" />
        <button
          className={buttonClass('secondary', 'sm')}
          onClick={() =>
            onDecide({
              allow: false,
              message: wanted
                ? `The user did not approve the plan and asks for this change: ${wanted}`
                : 'The user did not approve the plan.'
            })
          }
          data-testid="plan-reject"
        >
          {wanted ? 'Send back with this change' : 'Reject'}
        </button>
      </div>
    </div>
  )
}

/** A tool call that waits for a yes or a no. ⌘↵ allows and ⌘⌫ denies the first one. */
function ToolCard({
  approval,
  cwd,
  onDecide
}: {
  approval: Approval
  cwd: string
  onDecide: Decide
}): React.JSX.Element {
  const summary = toolSummary(approval.input, cwd)
  return (
    <div className={CARD} data-testid="approval">
      <div className={HEAD}>
        <Diamond />
        <strong className="flex-1 text-[14px] font-semibold">
          {approval.title ?? `Claude wants to use ${approval.toolName}`}
        </strong>
      </div>
      <div className="flex flex-col gap-1.5 px-3.5 py-2.5">
        {summary && (
          <span className="font-mono text-[12.5px] text-ink [overflow-wrap:anywhere]">
            {summary}
          </span>
        )}
        <details className="text-[12.5px] text-quiet">
          <summary>Show the full request</summary>
          <pre className="mt-1.5 max-h-60 overflow-auto rounded-lg border border-hair bg-track p-2.5 font-mono text-[12px] text-ink">
            {JSON.stringify(approval.input, null, 2)}
          </pre>
        </details>
      </div>
      <div className={ACTIONS}>
        <button
          className={buttonClass('primary', 'sm')}
          data-testid="allow"
          onClick={() => onDecide({ allow: true })}
        >
          Allow <span className="font-mono text-[11px] opacity-70">⌘↵</span>
        </button>
        <button
          className={buttonClass('secondary', 'sm')}
          data-testid="deny"
          onClick={() => onDecide({ allow: false })}
        >
          Deny <Kbd>⌘⌫</Kbd>
        </button>
      </div>
    </div>
  )
}

/**
 * Whatever a thread is waiting on me for. A question and a plan get their own
 * card. If Claude Code ever sends one in a shape this cannot read, it falls
 * back to the plain card, which at least shows the request.
 */
export function ApprovalCard({
  approval,
  cwd,
  modeAfterPlan,
  onDecide
}: {
  approval: Approval
  cwd: string
  modeAfterPlan: PermissionModeName
  onDecide: Decide
}): React.JSX.Element {
  if (approval.toolName === 'AskUserQuestion') {
    const questions = readQuestions(approval.input)
    if (questions) return <QuestionCard questions={questions} onDecide={onDecide} />
  }
  if (approval.toolName === 'ExitPlanMode') {
    const plan = readPlan(approval.input)
    if (plan) return <PlanCard plan={plan} modeAfter={modeAfterPlan} onDecide={onDecide} />
  }
  return <ToolCard approval={approval} cwd={cwd} onDecide={onDecide} />
}
