// /environments ページのデータ (SPA と noscript で共有する)

export type PcSpec = {
  name: string
  cpu: string
  gpu: string
  ram: string
  // わからない項目は省略する (その行は表示しない)
  storage?: string
  os?: string
}

export type DeviceSpec = {
  externalStorage: string
  earPhone: string
  mouse: string
  tablet: string
  keyDial: string
  controller: string
}

export type Phone = {
  name: string
  os: string
  rooted: boolean
}

export const environmentsPage = {
  title: "Environment",
  subtitle: "c30の開発環境",
}

export const pcs: PcSpec[] = [
  {
    name: "MSI Katana GF76 11UD (Charger Dead now)",
    cpu: "11th Gen Intel(R) Core(TM) i7-11800H @ 2.30 GHz",
    gpu: "RTX 3050 Ti Laptop GPU",
    ram: "16GB",
    storage: "512 GB NVMe",
    os: "Fedora Linux 44 (KDE Plasma Desktop Edition) x86_64 + Windows 11 Home 26H2 (デュアルブート)",
  },
  {
    name: "ThinkPad P14s Gen 1",
    cpu: "AMD Ryzen 7 PRO 4750U",
    gpu: "AMD Radeon Pro Graphics (内蔵)",
    ram: "16GB",
    storage: "256 GB NVMe",
    os: "Fedora Linux 45 (KDE Plasma Desktop Edition) x86_64",
  },
]

export const devices: DeviceSpec = {
  externalStorage: "1TB SSD + 4TB HDD",
  earPhone: "Yinyoo KBEAR K01 monkey",
  mouse: "Logicool G203 LIGHTSYNC",
  tablet: "Intuos Art medium CTH-690 + Huion Kamvas 13",
  keyDial: "Huion Keydial mini K20",
  controller: "Xbox One Controller",
}

// 表示ラベルと表示順
export const pcSpecRows: { label: string; key: Exclude<keyof PcSpec, "name"> }[] =
  [
    { label: "CPU", key: "cpu" },
    { label: "GPU", key: "gpu" },
    { label: "RAM", key: "ram" },
    { label: "Storage", key: "storage" },
    { label: "OS", key: "os" },
  ]

export const deviceRows: { label: string; key: keyof DeviceSpec }[] = [
  { label: "External Storage", key: "externalStorage" },
  { label: "Earphone", key: "earPhone" },
  { label: "Mouse", key: "mouse" },
  { label: "Tablet", key: "tablet" },
  { label: "KeyDial", key: "keyDial" },
  { label: "Controller", key: "controller" },
]

export const phones: Phone[] = [
  {
    name: "AQUOS R9",
    os: "Android 15",
    rooted: false,
  },
]

export const formatRooted = (rooted: boolean): string => (rooted ? "Yes" : "No")
