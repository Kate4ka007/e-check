/**
 * Цвет и иконка системной категории в редакторе позиций.
 * Идентификатор в API — slug, см. ReceiptCategoryResolver.toApiId.
 */
export const CATEGORY_APPEARANCE: Record<string, { icon: string; chip: string; focus: string }> = {
  groceries: {
    icon: 'i-lucide-shopping-basket',
    chip: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
    focus:
      'ring-sky-300/70 dark:ring-sky-700/60 focus-visible:outline-sky-500/30! focus-visible:ring-sky-500!',
  },
  restaurants: {
    icon: 'i-lucide-utensils',
    chip: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200',
    focus:
      'ring-orange-300/70 dark:ring-orange-700/60 focus-visible:outline-orange-500/30! focus-visible:ring-orange-500!',
  },
  household: {
    icon: 'i-lucide-house',
    chip: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200',
    focus:
      'ring-teal-300/70 dark:ring-teal-700/60 focus-visible:outline-teal-500/30! focus-visible:ring-teal-500!',
  },
  transport: {
    icon: 'i-lucide-car',
    chip: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',
    focus:
      'ring-amber-300/70 dark:ring-amber-700/60 focus-visible:outline-amber-500/30! focus-visible:ring-amber-500!',
  },
  health: {
    icon: 'i-lucide-heart-pulse',
    chip: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200',
    focus:
      'ring-rose-300/70 dark:ring-rose-700/60 focus-visible:outline-rose-500/30! focus-visible:ring-rose-500!',
  },
  personal_care: {
    icon: 'i-lucide-sparkles',
    chip: 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-200',
    focus:
      'ring-pink-300/70 dark:ring-pink-700/60 focus-visible:outline-pink-500/30! focus-visible:ring-pink-500!',
  },
  clothing: {
    icon: 'i-lucide-shirt',
    chip: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200',
    focus:
      'ring-indigo-300/70 dark:ring-indigo-700/60 focus-visible:outline-indigo-500/30! focus-visible:ring-indigo-500!',
  },
  electronics: {
    icon: 'i-lucide-cpu',
    chip: 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
    focus:
      'ring-slate-300/70 dark:ring-slate-600/60 focus-visible:outline-slate-500/30! focus-visible:ring-slate-500!',
  },
  entertainment: {
    icon: 'i-lucide-clapperboard',
    chip: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
    focus:
      'ring-violet-300/70 dark:ring-violet-700/60 focus-visible:outline-violet-500/30! focus-visible:ring-violet-500!',
  },
  services: {
    icon: 'i-lucide-wrench',
    chip: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-200',
    focus:
      'ring-cyan-300/70 dark:ring-cyan-700/60 focus-visible:outline-cyan-500/30! focus-visible:ring-cyan-500!',
  },
  other: {
    icon: 'i-lucide-tag',
    chip: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200',
    focus:
      'ring-neutral-300/70 dark:ring-neutral-600/60 focus-visible:outline-neutral-500/30! focus-visible:ring-neutral-500!',
  },
  uncategorized: {
    icon: 'i-lucide-circle-dashed',
    chip: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
    focus:
      'ring-neutral-300/70 dark:ring-neutral-600/60 focus-visible:outline-neutral-500/30! focus-visible:ring-neutral-500!',
  },
}

const FALLBACK = CATEGORY_APPEARANCE.other!

export function categoryAppearance(categoryId: string | null | undefined) {
  if (!categoryId) return FALLBACK
  return CATEGORY_APPEARANCE[categoryId] ?? FALLBACK
}
