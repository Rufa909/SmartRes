import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SmartRes",
  description: "Khám phá thực đơn, gọi món tại bàn và thưởng thức bữa ăn tại SmartRes."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}

