/**
 * Hands a captured photo back to the "Aggiungi carta" screen that opened the camera, so the camera can
 * simply go back instead of stacking a second form (which lost what the user had already typed).
 */
let pendingPhotoUri: string | null = null;

export function setPendingPhoto(uri: string) {
  pendingPhotoUri = uri;
}

export function takePendingPhoto(): string | null {
  const uri = pendingPhotoUri;
  pendingPhotoUri = null;
  return uri;
}
