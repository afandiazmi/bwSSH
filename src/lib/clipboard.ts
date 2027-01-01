import { api } from './api'
import { toastError, toastSuccess } from '../store/toastStore'

interface CopyFeedback {
  title: string
  message?: string
}

export async function copyTextToClipboard(
  text: string,
  feedback?: CopyFeedback,
): Promise<boolean> {
  if (!text) return false
  try {
    await api.clipboardWriteText(text)
    if (feedback) {
      toastSuccess(feedback.title, feedback.message)
    }
    return true
  } catch {
    toastError('Could not copy to the clipboard', 'The system clipboard is unavailable.')
    return false
  }
}
