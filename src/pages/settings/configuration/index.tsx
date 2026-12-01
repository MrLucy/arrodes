import { GalleryStorageSettings } from "./gallery-storage";

export function ConfigurationPage() {
  return (
    <>
      <h1 className="mb-5 text-2xl font-semibold">配置项</h1>
      <div className="border-y border-border">
        <GalleryStorageSettings />
      </div>
    </>
  );
}
