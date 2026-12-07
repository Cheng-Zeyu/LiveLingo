// Shared language table: [code used by the translator, display name, Tesseract OCR code, Chrome built-in Translator code]
(function () {
  const L = [
    ['af', 'Afrikaans', 'afr'], ['sq', 'Albanian', 'sqi'], ['ar', 'Arabic', 'ara'],
    ['hy', 'Armenian', 'hye'], ['az', 'Azerbaijani', 'aze'], ['eu', 'Basque', 'eus'],
    ['be', 'Belarusian', 'bel'], ['bn', 'Bengali', 'ben'], ['bs', 'Bosnian', 'bos'],
    ['bg', 'Bulgarian', 'bul'], ['ca', 'Catalan', 'cat'], ['zh-CN', 'Chinese (Simplified)', 'chi_sim', 'zh'],
    ['zh-TW', 'Chinese (Traditional)', 'chi_tra', 'zh-Hant'], ['hr', 'Croatian', 'hrv'], ['cs', 'Czech', 'ces'],
    ['da', 'Danish', 'dan'], ['nl', 'Dutch', 'nld'], ['en', 'English', 'eng'],
    ['eo', 'Esperanto', 'epo'], ['et', 'Estonian', 'est'], ['tl', 'Filipino', 'tgl', 'fil'],
    ['fi', 'Finnish', 'fin'], ['fr', 'French', 'fra'], ['gl', 'Galician', 'glg'],
    ['ka', 'Georgian', 'kat'], ['de', 'German', 'deu'], ['el', 'Greek', 'ell'],
    ['gu', 'Gujarati', 'guj'], ['ht', 'Haitian Creole', 'hat'], ['iw', 'Hebrew', 'heb', 'he'],
    ['hi', 'Hindi', 'hin'], ['hu', 'Hungarian', 'hun'], ['is', 'Icelandic', 'isl'],
    ['id', 'Indonesian', 'ind'], ['ga', 'Irish', 'gle'], ['it', 'Italian', 'ita'],
    ['ja', 'Japanese', 'jpn'], ['kn', 'Kannada', 'kan'], ['kk', 'Kazakh', 'kaz'],
    ['km', 'Khmer', 'khm'], ['ko', 'Korean', 'kor'], ['ku', 'Kurdish', 'kmr'],
    ['lo', 'Lao', 'lao'], ['la', 'Latin', 'lat'], ['lv', 'Latvian', 'lav'],
    ['lt', 'Lithuanian', 'lit'], ['mk', 'Macedonian', 'mkd'], ['ms', 'Malay', 'msa'],
    ['ml', 'Malayalam', 'mal'], ['mt', 'Maltese', 'mlt'], ['mr', 'Marathi', 'mar'],
    ['mn', 'Mongolian', 'mon'], ['my', 'Myanmar (Burmese)', 'mya'], ['ne', 'Nepali', 'nep'],
    ['no', 'Norwegian', 'nor'], ['fa', 'Persian', 'fas'], ['pl', 'Polish', 'pol'],
    ['pt', 'Portuguese', 'por'], ['pa', 'Punjabi', 'pan'], ['ro', 'Romanian', 'ron'],
    ['ru', 'Russian', 'rus'], ['sr', 'Serbian', 'srp'], ['si', 'Sinhala', 'sin'],
    ['sk', 'Slovak', 'slk'], ['sl', 'Slovenian', 'slv'], ['es', 'Spanish', 'spa'],
    ['sw', 'Swahili', 'swa'], ['sv', 'Swedish', 'swe'], ['ta', 'Tamil', 'tam'],
    ['te', 'Telugu', 'tel'], ['th', 'Thai', 'tha'], ['tr', 'Turkish', 'tur'],
    ['uk', 'Ukrainian', 'ukr'], ['ur', 'Urdu', 'urd'], ['uz', 'Uzbek', 'uzb'],
    ['vi', 'Vietnamese', 'vie'], ['cy', 'Welsh', 'cym'], ['yi', 'Yiddish', 'yid']
  ];

  const LANGS = L.map(([code, name, tess, builtin]) => ({ code, name, tess, builtin: builtin || code }));
  const byCode = Object.fromEntries(LANGS.map(l => [l.code.toLowerCase(), l]));

  // Accepts things like "en-US", "pt_BR", "zh-Hant", "he" and returns our entry (or null).
  function findLang(code) {
    if (!code) return null;
    let c = String(code).trim().replace('_', '-').toLowerCase();
    if (byCode[c]) return byCode[c];
    if (c === 'he') return byCode['iw'];
    if (c === 'fil') return byCode['tl'];
    if (c.startsWith('zh')) return /hant|tw|hk|mo/.test(c) ? byCode['zh-tw'] : byCode['zh-cn'];
    const base = c.split('-')[0];
    if (base === 'nb' || base === 'nn') return byCode['no'];
    return byCode[base] || null;
  }

  self.TL_LANGS = LANGS;
  self.TL_findLang = findLang;
})();
