import { Head, Html, Main, NextScript } from "next/document";

export default function Document() {
  return <Html lang="en">
    <Head>
      <meta name="theme-color" content="#101513" />
      <meta name="color-scheme" content="dark" />
      <meta name="format-detection" content="telephone=no" />
      <script dangerouslySetInnerHTML={{ __html: `document.documentElement.dataset.theme = "dark";` }} />
    </Head>
    <body>
      <Main />
      <NextScript />
    </body>
  </Html>;
}
