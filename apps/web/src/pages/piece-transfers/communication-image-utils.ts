export function isCommunicationImage(file: File): boolean {
  return /^(image\/(jpeg|png|webp))$/i.test(file.type) ||
    ((!file.type || file.type === "application/octet-stream") && /\.(jpe?g|png|webp)$/i.test(file.name));
}
