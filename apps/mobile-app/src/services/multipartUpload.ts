export interface MultipartUploadRequest {
  url: string;
  accessToken: string;
  fileUri: string;
  fieldName: string;
  mimeType: string;
  parameters?: Record<string, string>;
}

export interface MultipartUploadResponse<TBody = unknown> {
  ok: boolean;
  status: number;
  body: TBody;
}

/**
 * Streams a multipart/form-data file upload directly from disk via `expo-file-system`'s
 * native `UploadTask`. Avoids Expo SDK 58 WinterCG `fetch` throwing
 * `"Unsupported FormDataPart implementation"` on React Native `{ uri, name, type }` objects
 * and prevents buffering large videos into JS memory.
 */
export async function uploadMultipartFile<TBody = unknown>(
  req: MultipartUploadRequest,
): Promise<MultipartUploadResponse<TBody>> {
  const { File, UploadTask, UploadType } = await import('expo-file-system');
  const file = new File(req.fileUri);
  const task = new UploadTask(file, req.url, {
    httpMethod: 'POST',
    uploadType: UploadType.MULTIPART,
    fieldName: req.fieldName,
    mimeType: req.mimeType,
    parameters: req.parameters,
    headers: {
      Authorization: `Bearer ${req.accessToken}`,
    },
  });

  try {
    const result = await task.uploadAsync();
    let parsed: unknown = {};
    if (result.body) {
      try {
        parsed = JSON.parse(result.body);
      } catch {
        parsed = {};
      }
    }
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      body: parsed as TBody,
    };
  } finally {
    task.release();
  }
}
