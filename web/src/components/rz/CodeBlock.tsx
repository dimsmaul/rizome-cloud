import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Mono block on bg-code with a copy button. title: optional header label (e.g. "step 03"). */
export function CodeBlock({ code, title, className, preClassName }: { code: string; title?: React.ReactNode; className?: string; preClassName?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className={cn('relative overflow-hidden rounded-lg border bg-code', className)}>
      {title && <div className="border-b px-3 py-1.5 font-mono text-xs text-muted-foreground">{title}</div>}
      <Button variant="ghost" size="icon-xs" aria-label="Copy" onClick={copy} className="absolute right-1.5 top-1.5 text-muted-foreground">
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      </Button>
      <pre className={cn('overflow-x-auto p-3 pr-10 font-mono text-xs leading-5 text-foreground', preClassName)}>{code}</pre>
    </div>
  )
}
