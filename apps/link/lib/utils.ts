import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { ClassValue } from 'clsx'

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

function getModelExportName(modelName: string) {
  return modelName.trim().replace(/[\\/:*?"<>|]/g, '_') || 'model'
}

export { cn, getModelExportName }
