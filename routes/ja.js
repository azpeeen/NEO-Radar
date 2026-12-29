'use strict';

// 日本語のページ (/ja)。将来これが日本語版のトップになります。
// 英語のページとはテンプレートを共有していないので、ここは render するだけです。

const { Router } = require('express');

const router = Router();

router.get('/', (req, res) => {
  res.render('ja', { page: 'ja' });
});

module.exports = router;
