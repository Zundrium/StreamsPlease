export type HdrFormat = 'hdr10' | 'hlg' | 'dolbyVision';

const SDR = /(?:^|[^a-z0-9])sdr(?:$|[^a-z0-9])/i;
const HDR10 = /(?:^|[^a-z0-9])hdr(?:[ ._-]?10(?:[ ._-]?plus|\+)?)?(?:$|[^a-z0-9])/i;
const HLG = /(?:^|[^a-z0-9])hlg(?:10)?(?:$|[^a-z0-9])/i;
const DOLBY_VISION = /(?:^|[^a-z0-9])(?:dolby[ ._-]?vision|dovi|dv)(?:$|[^a-z0-9])/i;

export function hdrFormat(title: string): HdrFormat | undefined {
  if (SDR.test(title)) return;
  if (HDR10.test(title)) return 'hdr10';
  if (HLG.test(title)) return 'hlg';
  if (DOLBY_VISION.test(title)) return 'dolbyVision';
}

export function titleWithoutHdrLabels(title: string) {
  return title.replace(HDR10, ' ').replace(HLG, ' ').replace(DOLBY_VISION, ' ').trim();
}

export function hdrTransfer(value: string): HdrFormat | undefined {
  if (value === 'pq') return 'hdr10';
  if (value === 'hlg') return 'hlg';
}

export function hdrLabel(input: string, target: string, direct: boolean) {
  if (!hdrTransfer(input)) return '';
  if (direct || hdrTransfer(target)) return 'HDR';
  return target ? 'HDR → SDR' : 'HDR source';
}
