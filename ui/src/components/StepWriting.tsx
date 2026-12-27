import { duration } from '../core/chartData'
import { useNow } from '../core/now'
import { useLive } from '../liveStore'
import { Words } from './Words'

const count = new Intl.NumberFormat('en')

/** What an AI step's model is doing right now, in its own words, the way the
 *  assistant shows it (REQ-UI-66). On a card there is room for the last ones. */
export function StepWriting({ stepId, card }: { stepId: string; card?: 'full' | 'small' }) {
  const words = useLive((s) => s.writing[stepId])
  const node = useLive((s) => s.live.nodes[stepId])
  const now = useNow(node?.status === 'running', 1000)
  if (node?.status !== 'running') return null
  const since = node.turns.at(-1)?.from
  const doing = words?.text ? 'Writing' : words?.thinking ? 'Thinking' : 'Waiting for the model'
  const facts = [
    words?.chars ? `${count.format(words.chars)} chars` : '',
    since ? duration(Math.max(now - since, 0)) : '',
  ].filter(Boolean)
  if (card === 'small')
    return (
      <span className="step-card-usage" title={doing}>
        {words?.chars ? facts[0] : facts.at(-1)}
      </span>
    )
  const text = words?.text || words?.thinking
  return (
    <div className={card ? 'nodrag step-writing step-card-output' : 'step-writing'}>
      <p>
        <strong role="status">{doing}</strong>
        <span>{facts.join(' · ')}</span>
      </p>
      {text && <Words text={text} follow />}
    </div>
  )
}
