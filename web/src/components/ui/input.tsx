import type { InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn('h-8 w-full rounded-md border border-input bg-card px-3 text-sm', className)}
      {...props}
    />
  )
}
