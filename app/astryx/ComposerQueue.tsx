import { Button } from '@astryxdesign/core/Button'
import { Icon } from '@astryxdesign/core/Icon'
import { QueueListIcon } from '@heroicons/react/24/outline'
import { useChatComposerContext } from '@astryxdesign/core/Chat'

// Send button while a turn runs: says "Queue" in words, the round arrow icon alone did not.
export function ComposerQueueButton() {
  const c = useChatComposerContext()
  return <Button label="Queue" variant="primary" size="sm" className="s20-composer-queue" icon={<Icon icon={QueueListIcon} size="sm" />} isDisabled={!c?.canSend} onClick={() => c?.onSubmit(c.value)} />
}
