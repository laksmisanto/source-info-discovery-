
import "./globals.css";

export const metadata = {
  title: "SIDE | Source Discovery Engine",
  description: "Source Information Discovery Dashboard",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
