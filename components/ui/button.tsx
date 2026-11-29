import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/utils'

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-[15px] md:text-sm font-semibold tracking-[-0.01em] transition-[color,background-color,opacity,transform] active:opacity-60 disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive:
          'bg-destructive/12 text-destructive hover:bg-destructive/18 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/28',
        outline:
          'bg-secondary text-primary hover:bg-secondary/80',
        secondary:
          'bg-primary/12 text-primary hover:bg-primary/18 dark:bg-primary/20',
        ghost:
          'text-primary hover:bg-accent',
        link: 'text-primary font-normal hover:opacity-70',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3.5',
        sm: 'h-8 rounded-full gap-1.5 px-3.5 text-[13px] has-[>svg]:px-3',
        lg: 'h-12 rounded-[14px] px-6 text-[17px] has-[>svg]:px-5',
        icon: 'size-9 rounded-full',
        'icon-sm': 'size-8 rounded-full',
        'icon-lg': 'size-10 rounded-full',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : 'button'

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
