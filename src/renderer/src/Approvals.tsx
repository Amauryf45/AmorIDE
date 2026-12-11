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

type Decide = (decision: ApprovalDecision) => void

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
      className="approval question-card"
      data-testid="question-card"
      onSubmit={(event) => {
        event.preventDefault()
        if (answers) onDecide({ allow: true, answers })
      }}
    >
      {questions.map((question, index) => {
        const choice = choices[index]
        const type = question.multiSelect ? 'checkbox' : 'radio'
        const withPreview = question.options.filter((option) => option.preview)
        const shown =
          question.options.find((option) => option.label === looked[index]) ??
          question.options.find((option) => option.label === choice.picked[0]) ??
          withPreview[0]
        return (
          <fieldset key={index} className="question" data-testid="question">
            <legend>
              <span className="question-header">{question.header}</span>
              {question.question}
            </legend>
            {question.multiSelect && <p className="quiet question-hint">Choose any number.</p>}
            <div
              className={withPreview.length > 0 ? 'question-body with-preview' : 'question-body'}
            >
              <div className="question-options">
                {question.options.map((option) => (
                  <label
                    key={option.label}
                    className="option"
                    onMouseEnter={() => look(index, option.label)}
                    onFocus={() => look(index, option.label)}
                  >
                    <input
                      type={type}
                      name={`question-${index}`}
                      checked={choice.picked.includes(option.label)}
                      onChange={() => change(index, pick(question, choice, option.label))}
                    />
                    <span>
                      <span className="option-label">{option.label}</span>
                      {option.description && (
                        <span className="option-description">{option.description}</span>
                      )}
                    </span>
                  </label>
                ))}
                <label className="option">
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
                  />
                  <span className="option-other">
                    <span className="option-label">Something else</span>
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
                    />
                  </span>
                </label>
              </div>
              {withPreview.length > 0 && (
                <div className="option-preview" data-testid="option-preview" aria-live="polite">
                  <div className="quiet option-preview-title">{shown?.label}</div>
                  {shown?.preview ? (
                    <Prose text={shown.preview} />
                  ) : (
                    <p className="quiet">Nothing to preview for this option.</p>
                  )}
                </div>
              )}
            </div>
          </fieldset>
        )
      })}
      <div className="approval-actions">
        <button type="submit" className="primary" disabled={!answers} data-testid="answer-send">
          {questions.length === 1 ? 'Send answer' : 'Send answers'}
        </button>
        <button
          type="button"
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
  /** The mode offered first for going on once the plan is approved. */
  modeAfter: PermissionModeName
  onDecide: Decide
}): React.JSX.Element {
  const [feedback, setFeedback] = useState('')
  const [mode, setMode] = useState(modeAfter)
  const wanted = feedback.trim()
  return (
    <div className="approval plan-card" data-testid="plan-card">
      <div className="approval-head">
        <strong>Claude proposes a plan</strong>
        {plan.planFilePath && <span className="tool-summary">{plan.planFilePath}</span>}
      </div>
      <div className="plan-body" data-testid="plan-body">
        <Prose text={plan.plan} />
      </div>
      <label className="plan-feedback">
        <span>What should change? Leave empty to approve as it is.</span>
        <textarea
          rows={2}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          data-testid="plan-feedback"
        />
      </label>
      <div className="approval-actions">
        <button
          className="primary"
          disabled={wanted !== ''}
          onClick={() => onDecide({ allow: true, mode })}
          data-testid="plan-approve"
        >
          Approve plan
        </button>
        <label className="mode plan-mode">
          <span>then</span>
          <select
            value={mode}
            onChange={(event) => setMode(event.target.value as PermissionModeName)}
            disabled={wanted !== ''}
            data-testid="plan-mode"
          >
            {MODES.filter((entry) => entry.value !== 'plan').map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        <span className="spacer" />
        <button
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

/** A tool call that waits for a yes or a no. */
function ToolCard({
  approval,
  cwd,
  onDecide
}: {
  approval: Approval
  cwd: string
  onDecide: Decide
}): React.JSX.Element {
  return (
    <div className="approval" data-testid="approval">
      <div className="approval-head">
        <strong>{approval.title ?? `Claude wants to use ${approval.toolName}`}</strong>
        <span className="tool-summary">{toolSummary(approval.input, cwd)}</span>
      </div>
      <details>
        <summary>Show the full request</summary>
        <pre>{JSON.stringify(approval.input, null, 2)}</pre>
      </details>
      <div className="approval-actions">
        <button className="primary" data-testid="allow" onClick={() => onDecide({ allow: true })}>
          Allow
        </button>
        <button data-testid="deny" onClick={() => onDecide({ allow: false })}>
          Deny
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
