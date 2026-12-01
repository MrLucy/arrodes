const sizeUnits = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
const fileSizeFormatter = new Intl.NumberFormat("zh-CN", {
  maximumFractionDigits: 1,
});

export function formatFileSize(bytes: number) {
  let unit = 0;
  while (bytes >= 1024 && unit < sizeUnits.length - 1) {
    bytes /= 1024;
    unit += 1;
  }
  return `${fileSizeFormatter.format(bytes)} ${sizeUnits[unit]}`;
}
