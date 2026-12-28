import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export async function downloadStudentSolutionsBookletPdf(
  html: string,
  fileName: string,
): Promise<'saved' | 'print'> {
  if (isBrowser()) {
    await Print.printAsync({ html });
    return 'print';
  }

  const { uri } = await Print.printToFileAsync({ html });
  if (!await Sharing.isAvailableAsync()) {
    throw new Error('PDF is ready, but file sharing is not available on this device.');
  }
  await Sharing.shareAsync(uri, {
    mimeType: 'application/pdf',
    dialogTitle: `Save ${fileName}`,
    UTI: 'com.adobe.pdf',
  });
  return 'saved';
}
