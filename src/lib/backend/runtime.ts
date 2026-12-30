export interface RuntimeInfo {
  appVersion: string;
  engine: string;
  engineVersion: string;
  streamPort: number;
  downloadDir: string;
  mpvAvailable: boolean;
  mpvVersion: string | null;
  trailerAvailable: boolean;
  trailerRuntimeVersion: string | null;
}
