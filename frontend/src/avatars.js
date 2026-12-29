export const avatars = ["png","jpg","png","jpg","png","png","png","jpg"].map((extension,id) => "/avatars/"+id+"."+extension);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export function avatarSrc(user) {
  const id = user?.avatarUserId ?? user?.id;
  if ((id === "local" || uuid.test(id)) && uuid.test(user?.avatarRevision))
    return "/api/v1/auth/avatars/"+id+"/"+user.avatarRevision;
  return avatars[Number.isInteger(user?.avatar) ? user.avatar : 0] ?? avatars[0];
}
// Never infer the identity of a historical author from an editable account name.
export function revisionAvatar(entry, useUpload = true) {
  return entry?.authorId
    ? avatarSrc({id:entry.authorId,avatar:entry.avatar,avatarRevision:useUpload ? entry.avatarRevision : null})
    : avatars[0];
}
export function avatarFileError(file) {
  if (!file || !["image/png","image/jpeg"].includes(file.type)) return "请选择 PNG 或 JPEG 图片。";
  if (!file.size || file.size > 2*1024*1024) return "请选择不超过 2 MB 的非空图片。";
  return "";
}
