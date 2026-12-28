export type StudentDownloadState = {
  resultId: string
  type: 'report' | 'booklet'
}

export const isStudentDownloadActionActive = (
  downloading: StudentDownloadState | null,
  resultId: string | undefined,
  type: StudentDownloadState['type'],
) => Boolean(
  downloading
  && resultId
  && downloading.resultId === resultId
  && downloading.type === type,
)
