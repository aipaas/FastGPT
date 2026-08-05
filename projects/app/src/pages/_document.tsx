import { Html, Head, Main, NextScript } from 'next/document';

export default function Document() {
  return (
    <Html data-testid="_document-html-el-1">
      <Head data-testid="_document-head-el-1" />
      <body>
        <Main data-testid="_document-main-el-1" />
        <NextScript data-testid="_document-nextscript-el-1" />
      </body>
    </Html>
  );
}
