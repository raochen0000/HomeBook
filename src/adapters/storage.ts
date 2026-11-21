/**
 * 存储适配层（StorageAdapter，TECH §7.7）：统一封装「选图 → 压缩 → 上传 → 取公开 URL」。
 * 业务层只调本文件的 pickAndUpload*，不直接碰 supabase.storage —— 将来从 Supabase Storage
 * 切到阿里云 OSS 时，只需替换本文件实现。
 *
 * 约定（与迁移 0022 的 RLS 一致）：
 *   - public 桶读走公开 CDN，写受 RLS 管控（不开放客户端删除）。
 *   - 用户头像路径 {userId}.jpg；家庭头像 / 家庭背景使用 {familyId}.{version}.jpg ——
 *     文件名首段（split_part(name,'.',1)）即归属 id，共用 owner 写策略。家庭图片使用版本化
 *     路径，设置页可先上传草稿、确认保存后才替换数据库 URL，关闭时不会覆盖当前已生效图片。
 *     刻意放在桶根目录、不建子文件夹：本自托管实例的 storage.prefixes 表开了 RLS，却归
 *     supabase_storage_admin 独占、postgres 无权加策略；一旦路径含子文件夹，上传会因触发器
 *     向 prefixes 插行被 RLS 拒而失败（报 new row violates row-level security policy）。
 *     根目录对象不触发 prefixes 写入，从根上规避该限制。
 *   - upsert 需要 SELECT 策略：storage 上传是 `insert ... on conflict do update returning *`，
 *     ON CONFLICT 读冲突行、RETURNING 读回行都要 objects 上有 SELECT 策略；只建写策略
 *     会被 RLS 拒。故 0022 给两桶各加一条 SELECT（桶本就公开，TO public）。
 *   - 写按 owner 列把关：本实例 auth.uid() 在 storage 上下文取不到，故不依赖它，改用
 *     storage 服务端盖在 objects.owner / owner_id 的真实 uid（客户端伪造不了）——头像
 *     「文件名 = owner」、封面「owner 须为该家庭户主」。详见迁移 0022 注释。
 *   - 自托管开源 Supabase 无服务端图片变换，故上传前在客户端裁切并压缩为 JPEG。
 *     四类图片（用户头像、家庭头像、家庭封面、反馈图）实际上传字节均不得超过 2MB。
 */
import { decode } from 'base64-arraybuffer';
import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { supabase } from '@/lib/supabase';
import { isWithinUploadLimit } from './image-byte-limit';

export const AVATAR_BUCKET = 'homebook-user-avatars';
export const FAMILY_AVATAR_BUCKET = 'homebook-family-covers';
export const FAMILY_BACKGROUND_BUCKET = 'homebook-family-background';
/** 意见反馈截图桶（private；见迁移 0039）。路径 {userId}_{rand}.jpg，仅服务端可读取。 */
export const FEEDBACK_IMAGE_BUCKET = 'homebook-feedback-images';

/** 头像方形边长（px）。自托管无服务端变换，故落地即最终尺寸。 */
const IMAGE_SIZE = 512;
/** JPEG 压缩质量（0–1）。 */
const COMPRESS_QUALITY = 0.8;
/** 超出上传上限时先降质量，触底后再缩小；与反馈图同一策略。 */
const COMPRESS_ATTEMPTS = 5;
const QUALITY_FLOOR = 0.45;
const QUALITY_STEP = 0.15;
const SCALE_STEP = 0.8;

/** 反馈截图长边上限（px，保宽高比只缩不放）。体积上限与其它图片同为 2MB。 */
const FEEDBACK_MAX_EDGE = 1600;

/** Delete only files produced by the image picker or manipulator in this app's cache. */
export function removeTemporaryImage(uri: string): void {
  const cacheDirectory = FileSystem.cacheDirectory;
  if (!cacheDirectory || !uri.startsWith(cacheDirectory)) return;
  const relativePath = uri.slice(cacheDirectory.length);
  if (!/^(ImagePicker|ImageManipulator)\/[a-zA-Z0-9_.-]+$/.test(relativePath)) return;
  void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

/** 压缩后仍超过 2MB。调用方用 i18n 展示，不把 message 直接给用户。 */
export class ImageTooLargeError extends Error {
  constructor() {
    super('image exceeds 2MB');
    this.name = 'ImageTooLargeError';
  }
}

function assertWithinUploadLimit(base64: string): void {
  if (!isWithinUploadLimit(base64)) throw new ImageTooLargeError();
}

/** 先降质量，质量触底后再把 scale 乘 0.8。scale 从 1 起，由调用方乘到目标尺寸上。 */
async function compressWithinUploadLimit(
  initialQuality: number,
  render: (scale: number, quality: number) => Promise<string>,
): Promise<string> {
  let scale = 1;
  let quality = initialQuality;
  for (let attempt = 0; attempt < COMPRESS_ATTEMPTS; attempt++) {
    const base64 = await render(scale, quality);
    if (isWithinUploadLimit(base64)) return base64;
    if (quality > QUALITY_FLOOR) quality = Math.round((quality - QUALITY_STEP) * 100) / 100;
    else scale *= SCALE_STEP;
  }
  throw new ImageTooLargeError();
}

async function saveJpegBase64(
  uri: string,
  prepare: (ctx: ReturnType<typeof ImageManipulator.manipulate>) => void,
  quality: number,
): Promise<string> {
  const ctx = ImageManipulator.manipulate(uri);
  prepare(ctx);
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: quality, format: SaveFormat.JPEG, base64: true });
  removeTemporaryImage(out.uri);
  if (!out.base64) throw new Error('图片压缩失败');
  return out.base64;
}

/** 用户主动取消选图（非错误，UI 静默处理）。 */
export class PickCanceledError extends Error {
  constructor() {
    super('canceled');
    this.name = 'PickCanceledError';
  }
}

/** 相册权限被拒（UI 提示去设置开启）。 */
export class PermissionDeniedError extends Error {
  constructor() {
    super('相册权限未授予');
    this.name = 'PermissionDeniedError';
  }
}

/** 弹相册选图（方形裁剪），取消则抛 PickCanceledError，无权限抛 PermissionDeniedError。 */
async function pickSquareImage(): Promise<string> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new PermissionDeniedError();

  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  if (res.canceled || !res.assets?.length) throw new PickCanceledError();
  return res.assets[0].uri;
}

/** 压缩为方形 JPEG，返回 base64（不含 data: 前缀）。结果必须 ≤ 2MB。 */
async function compressToBase64(uri: string): Promise<string> {
  return compressWithinUploadLimit(COMPRESS_QUALITY, (scale, quality) => {
    const edge = Math.max(1, Math.round(IMAGE_SIZE * scale));
    return saveJpegBase64(uri, (ctx) => ctx.resize({ width: edge, height: edge }), quality);
  });
}

/** 上传到 public 桶（同路径 upsert 覆盖），返回带时间戳的公开 URL（破缓存）。 */
async function uploadPublic(bucket: string, path: string, base64: string): Promise<string> {
  assertWithinUploadLimit(base64);
  const { error } = await supabase.storage.from(bucket).upload(path, decode(base64), {
    contentType: 'image/jpeg',
    upsert: true,
  });
  if (error) throw error;

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  // 路径固定（覆盖上传），URL 不变会命中 CDN/本地旧缓存；追加版本参数强制刷新。
  return `${data.publicUrl}?v=${Date.now()}`;
}

/** 选图并上传为「我的头像」，返回公开 URL；取消返回 null。 */
export async function pickAndUploadAvatar(userId: string): Promise<string | null> {
  let uri: string;
  try {
    uri = await pickSquareImage();
  } catch (e) {
    if (e instanceof PickCanceledError) return null;
    throw e;
  }
  try {
    const base64 = await compressToBase64(uri);
    return await uploadPublic(AVATAR_BUCKET, `${userId}.jpg`, base64);
  } finally {
    removeTemporaryImage(uri);
  }
}

/** 选图并上传为「家庭头像」（方形裁 512），返回公开 URL；取消返回 null。仅户主有写权限（RLS 兜底）。 */
export async function pickAndUploadFamilyAvatar(familyId: string): Promise<string | null> {
  let uri: string;
  try {
    uri = await pickSquareImage();
  } catch (e) {
    if (e instanceof PickCanceledError) return null;
    throw e;
  }
  try {
    const base64 = await compressToBase64(uri);
    return await uploadPublic(FAMILY_AVATAR_BUCKET, `${familyId}.${imageVersion()}.jpg`, base64);
  } finally {
    removeTemporaryImage(uri);
  }
}

/** 家庭封面固定为与家庭页一致的 3:1 宽幅比例。 */
export const FAMILY_COVER_ASPECT = 3;
const COVER_MAX_WIDTH = 1280;

export type PickedFamilyCover = { uri: string; width: number; height: number };
export type FamilyCoverCrop = { originX: number; originY: number; width: number; height: number };

/** 弹相册选图，随后在应用内以 3:1 取景；取消抛 PickCanceledError。 */
async function pickFullImage(): Promise<PickedFamilyCover> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new PermissionDeniedError();

  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (res.canceled || !res.assets?.length) throw new PickCanceledError();
  const asset = res.assets[0];
  if (!asset.width || !asset.height) {
    removeTemporaryImage(asset.uri);
    throw new Error('无法读取图片尺寸');
  }
  return { uri: asset.uri, width: asset.width, height: asset.height };
}

/** 默认居中取景；用于旧入口与裁切页首次展示。 */
export function defaultFamilyCoverCrop(image: PickedFamilyCover): FamilyCoverCrop {
  if (image.width / image.height >= FAMILY_COVER_ASPECT) {
    const width = image.height * FAMILY_COVER_ASPECT;
    return { originX: (image.width - width) / 2, originY: 0, width, height: image.height };
  }
  const height = Math.floor(image.width / FAMILY_COVER_ASPECT);
  const width = height * FAMILY_COVER_ASPECT;
  return { originX: (image.width - width) / 2, originY: (image.height - height) / 2, width, height };
}

/** 裁切并压缩为 JPEG（输出宽 1280），返回 base64（不含 data: 前缀）。结果必须 ≤ 2MB。 */
async function compressCroppedCoverToBase64(image: PickedFamilyCover, crop: FamilyCoverCrop): Promise<string> {
  const originX = Math.max(0, Math.min(Math.round(crop.originX), image.width - 1));
  const originY = Math.max(0, Math.min(Math.round(crop.originY), image.height - 1));
  const cropWidth = Math.max(1, Math.min(Math.round(crop.width), image.width - originX));
  const cropHeight = Math.max(1, Math.min(Math.round(crop.height), image.height - originY));
  return compressWithinUploadLimit(COMPRESS_QUALITY, (scale, quality) =>
    saveJpegBase64(
      image.uri,
      (ctx) => {
        ctx.crop({ originX, originY, width: cropWidth, height: cropHeight }).resize({
          width: Math.max(1, Math.round(COVER_MAX_WIDTH * scale)),
        });
      },
      quality,
    ),
  );
}

/**
 * 选图并上传为「家庭背景封面」（宽幅大图，家庭页 hero 背景 / 加入预览卡），返回公开 URL；取消返回 null。
 * 路径 {familyId}.{version}.jpg：split_part(name,'.',1) 是家庭 id，复用家庭背景桶的户主写策略。
 */
export async function pickAndUploadFamilyCover(familyId: string): Promise<string | null> {
  const image = await pickFamilyCoverImage();
  if (!image) return null;
  try {
    return await uploadCroppedFamilyCover(familyId, image, defaultFamilyCoverCrop(image));
  } finally {
    removeTemporaryImage(image.uri);
  }
}

/** 选择家庭封面原图；由设置页的 3:1 裁切界面决定最终取景。 */
export async function pickFamilyCoverImage(): Promise<PickedFamilyCover | null> {
  try {
    return await pickFullImage();
  } catch (e) {
    if (e instanceof PickCanceledError) return null;
    throw e;
  }
}

/** 将用户确认的 3:1 取景上传为家庭封面草稿，不写回 families 表。 */
export async function uploadCroppedFamilyCover(
  familyId: string,
  image: PickedFamilyCover,
  crop: FamilyCoverCrop,
): Promise<string> {
  const base64 = await compressCroppedCoverToBase64(image, crop);
  return uploadPublic(FAMILY_BACKGROUND_BUCKET, `${familyId}.${imageVersion()}.jpg`, base64);
}

/** 家庭图片草稿用不可预测版本后缀，既避缓存也避免关闭设置时覆盖当前公开对象。 */
function imageVersion(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// ── 意见反馈截图（多选、保宽高比、压到与桶一致的 2MB 内）────────────────────────
// 头像那套是「方形裁 512 + 单张覆盖」，反馈截图完全不同，故独立一套：pick 拿本地 uri 供
// 即时预览，upload 在提交时统一压缩上传（提交失败仅留孤儿对象，MVP 可接受）。

/** 已选待上传的反馈图（含尺寸，供压缩时判断长边、只缩不放）。 */
export type PickedImage = { uri: string; width: number; height: number };

/** 弹相册多选反馈截图（最多 remaining 张），返回本地 uri + 尺寸；取消返回 []。 */
export async function pickFeedbackImages(remaining: number): Promise<PickedImage[]> {
  if (remaining <= 0) return [];
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new PermissionDeniedError();

  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true, // 多选与 allowsEditing 互斥，故不裁剪
    selectionLimit: remaining,
    // 不设 quality：提交前会用 ImageManipulator 再压一次，此处再让 PHPicker 满质量重编码是白做，
    // 且重编码要先载入图片表征——正是模拟器上 "无法载入 public.png 类型表征" 报错的那一步。
  });
  if (res.canceled || !res.assets?.length) return [];
  return res.assets.slice(0, remaining).map((a) => ({ uri: a.uri, width: a.width, height: a.height }));
}

/** 压缩单张为 JPEG base64：长边超限等比缩小，先降质量、触底再降尺寸，直至 ≤ 2MB。 */
async function compressFeedbackImage(img: PickedImage): Promise<string> {
  const longEdge = Math.max(img.width, img.height);
  const edgeScale = longEdge > FEEDBACK_MAX_EDGE ? FEEDBACK_MAX_EDGE / longEdge : 1;
  return compressWithinUploadLimit(0.7, (scale, quality) => {
    const applied = edgeScale * scale;
    return saveJpegBase64(
      img.uri,
      (ctx) => {
        if (applied < 1) ctx.resize({ width: Math.max(1, Math.round(img.width * applied)) });
      },
      quality,
    );
  });
}

/** 上传反馈截图到私有桶，返回桶内对象路径数组（供 submit_feedback 落库）。任一张失败即抛。 */
export async function uploadFeedbackImages(userId: string, images: PickedImage[]): Promise<string[]> {
  const paths: string[] = [];
  for (const img of images) {
    const base64 = await compressFeedbackImage(img);
    assertWithinUploadLimit(base64);
    // 前缀须为本人 uid（RLS 写策略 starts_with(name, owner || '_')）；后缀随机避免碰撞。
    const path = `${userId}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await supabase.storage.from(FEEDBACK_IMAGE_BUCKET).upload(path, decode(base64), {
      contentType: 'image/jpeg',
      upsert: false,
    });
    if (error) throw error;
    paths.push(path);
  }
  return paths;
}
