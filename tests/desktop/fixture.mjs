import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const filename = 'Playback test 01.mkv';
const subtitles = `1
00:00:00,000 --> 00:01:59,000
StreamsPlease subtitle check
`;
const tracks = [
  '-map', '0:v', '-map', '1:a', '-map', '1:a', '-map', '2:s',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '31', '-g', '24',
  '-c:a', 'aac', '-c:s', 'srt',
  '-metadata:s:a:0', 'language=jpn', '-metadata:s:a:0', 'title=Japanese',
  '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=English',
  '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=Captions'
];

function createVideo(folder) {
  const script = join(folder, 'captions.srt');
  writeFileSync(script, subtitles);
  const video = join(folder, filename);
  execFileSync('ffmpeg.exe', [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24:duration=120',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=120',
    '-i', script, ...tracks, video
  ], { windowsHide: true });
  return video;
}

function sha1(bytes) {
  return createHash('sha1').update(bytes).digest();
}

function torrentInfo(file) {
  const size = 262144;
  const pieces = [];
  for (let offset = 0; offset < file.length; offset += size) {
    pieces.push(sha1(file.subarray(offset, offset + size)));
  }
  const header = `d6:lengthi${file.length}e4:name${filename.length}:${filename}12:piece lengthi${size}e`;
  return Buffer.concat([Buffer.from(`${header}6:pieces${pieces.length * 20}:`), ...pieces, Buffer.from('7:privatei1ee')]);
}

export function videoFixture(folder) {
  const video = createVideo(folder);
  const bytes = readFileSync(video);
  const info = torrentInfo(bytes);
  const hash = sha1(info).toString('hex');
  const magnet = `magnet:?xt=urn:btih:${hash}&dn=Playback%20test`;
  const torrent = Buffer.concat([Buffer.from('d4:info'), info, Buffer.from('e')]);
  return { video, hash, magnet, torrent, bytes };
}

export function installFixture(profile, fixture) {
  const { video, hash, torrent } = fixture;
  const session = join(profile, 'session');
  const output = join(profile, 'media', hash);
  mkdirSync(output, { recursive: true });
  mkdirSync(session);
  copyFileSync(video, join(output, filename));
  const saved = { info_hash: hash, output_folder: output, is_paused: true, trackers: [], only_files: [0] };
  writeFileSync(join(session, 'session.json'), JSON.stringify({ torrents: { 0: saved } }));
  writeFileSync(join(session, `${hash}.torrent`), torrent);
}
