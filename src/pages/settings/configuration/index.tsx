import { SettingsPage } from "../settings-page";
import { GalleryStorageSettings } from "./gallery-storage";

export function ConfigurationPage() {
  return (
    <SettingsPage description="管理画廊存储和本机配置。" title="配置项">
      <GalleryStorageSettings />
    </SettingsPage>
  );
}
