// ============================================
// PREPTRACK - Shared Document & Link Utilities
// Supports PDF validation, Google Drive / Docs / Slides
// link detection, embeddability checks, and metadata helpers.
// ============================================

(function (root) {
  'use strict';

  const MAX_PDF_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB (matches Supabase Storage bucket limit)

  const RESOURCE_CATEGORIES = [
    'Lesson Materials',
    'Lecture Notes',
    'Handouts',
    'Assignments',
    'Reference Materials',
    'Past Questions',
    'Other'
  ];

  const PT_META_REGEX = /^\[\[PTMETA\|(\{[^\n]*\})\]\]\r?\n?/;

  function formatFileSize(bytes) {
    const num = Number(bytes) || 0;
    if (num >= 1024 * 1024) {
      return (num / (1024 * 1024)).toFixed(1) + ' MB';
    }
    if (num >= 1024) {
      return Math.round(num / 1024) + ' KB';
    }
    return num + ' B';
  }

  /**
   * Parse and validate a Google Drive PDF, Google Docs, or Google Slides URL.
   * Returns normalized embed URL without downloading or duplicating the file.
   */
  function parseGoogleDriveUrl(rawUrl) {
    const input = String(rawUrl || '').trim();
    if (!input) {
      return { valid: false, error: 'Please paste a Google Drive, Google Docs, or Google Slides URL.' };
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(input);
    } catch (e) {
      return { valid: false, error: 'Invalid URL format. Please paste a complete https:// Google Drive link.' };
    }

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return { valid: false, error: 'URL must start with https://.' };
    }

    const host = parsedUrl.hostname.toLowerCase();
    const path = parsedUrl.pathname;

    const isDriveHost = host === 'drive.google.com' || host.endsWith('.drive.google.com');
    const isDocsHost = host === 'docs.google.com';

    if (!isDriveHost && !isDocsHost) {
      return {
        valid: false,
        error: 'URL must be from drive.google.com or docs.google.com (Google Drive PDF, Google Docs, or Google Slides).'
      };
    }

    // Reject folder / drive root links that cannot be embedded as a single document
    if (/\/drive\/(?:u\/\d+\/)?folders\//i.test(path) || path === '/drive' || path === '/drive/my-drive') {
      return {
        valid: false,
        embeddable: false,
        error: 'Google Drive folder links cannot be embedded. Please paste a link to an individual PDF, Google Doc, or Google Slides file.'
      };
    }

    // Reject unsupported Google workspace formats (Sheets / Forms) with clear guidance
    if (isDocsHost && /^\/spreadsheets\//i.test(path)) {
      return {
        valid: false,
        embeddable: false,
        error: 'Google Sheets links are not supported here. Supported types are Google Drive PDFs, Google Docs, and Google Slides.'
      };
    }
    if (isDocsHost && /^\/forms\//i.test(path)) {
      return {
        valid: false,
        embeddable: false,
        error: 'Google Forms links are not supported here. Supported types are Google Drive PDFs, Google Docs, and Google Slides.'
      };
    }

    // 1. Google Docs: https://docs.google.com/document/d/<id>/... or /d/e/<pubId>/pub
    if (isDocsHost && /^\/document\//i.test(path)) {
      const pubMatch = path.match(/\/document\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9_-]+)/);
      if (pubMatch) {
        const pubId = pubMatch[1];
        return {
          valid: true,
          embeddable: true,
          fileId: pubId,
          isPublishedWeb: true,
          driveDocType: 'doc',
          label: 'Google Docs',
          originalUrl: input,
          embedUrl: `https://docs.google.com/document/d/e/${pubId}/pub?embedded=true`,
          thumbnailUrl: null
        };
      }
      const docMatch = path.match(/\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{10,})/);
      if (docMatch) {
        const fileId = docMatch[1];
        return {
          valid: true,
          embeddable: true,
          fileId,
          isPublishedWeb: false,
          driveDocType: 'doc',
          label: 'Google Docs',
          originalUrl: input,
          embedUrl: `https://docs.google.com/document/d/${fileId}/preview`,
          thumbnailUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w600`
        };
      }
      return { valid: false, error: 'Could not find a valid Google Docs document ID in this URL.' };
    }

    // 2. Google Slides: https://docs.google.com/presentation/d/<id>/... or /d/e/<pubId>/pub
    if (isDocsHost && /^\/presentation\//i.test(path)) {
      const pubMatch = path.match(/\/presentation\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9_-]+)/);
      if (pubMatch) {
        const pubId = pubMatch[1];
        return {
          valid: true,
          embeddable: true,
          fileId: pubId,
          isPublishedWeb: true,
          driveDocType: 'slides',
          label: 'Google Slides',
          originalUrl: input,
          embedUrl: `https://docs.google.com/presentation/d/e/${pubId}/embed?start=false&loop=false&delayms=3000`,
          thumbnailUrl: null
        };
      }
      const slideMatch = path.match(/\/presentation\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{10,})/);
      if (slideMatch) {
        const fileId = slideMatch[1];
        return {
          valid: true,
          embeddable: true,
          fileId,
          isPublishedWeb: false,
          driveDocType: 'slides',
          label: 'Google Slides',
          originalUrl: input,
          embedUrl: `https://docs.google.com/presentation/d/${fileId}/embed?start=false&loop=false&delayms=3000`,
          thumbnailUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w600`
        };
      }
      return { valid: false, error: 'Could not find a valid Google Slides presentation ID in this URL.' };
    }

    // 3. Google Drive file / PDF: /file/d/<id>/..., /open?id=<id>, /uc?id=<id>
    if (isDriveHost) {
      let fileId = null;
      const fileMatch = path.match(/\/file\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{10,})/);
      if (fileMatch) {
        fileId = fileMatch[1];
      } else if (parsedUrl.searchParams.get('id')) {
        const qId = parsedUrl.searchParams.get('id').trim();
        if (/^[a-zA-Z0-9_-]{10,}$/.test(qId)) {
          fileId = qId;
        }
      }

      if (fileId) {
        return {
          valid: true,
          embeddable: true,
          fileId,
          isPublishedWeb: false,
          driveDocType: 'pdf',
          label: 'Google Drive PDF',
          originalUrl: input,
          embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
          thumbnailUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w600`
        };
      }
    }

    return {
      valid: false,
      error: 'Unrecognized Google Drive URL. Use a sharing link from Google Drive (/file/d/...), Google Docs (/document/d/...), or Google Slides (/presentation/d/...).'
    };
  }

  /**
   * Check whether a parsed Google Drive link can be embedded.
   * Performs structural validation and a lightweight thumbnail/reachability probe in browsers.
   */
  async function checkDriveEmbeddability(rawUrl) {
    const parsed = typeof rawUrl === 'string' ? parseGoogleDriveUrl(rawUrl) : rawUrl;
    if (!parsed || !parsed.valid) {
      return {
        valid: false,
        embeddable: false,
        error: (parsed && parsed.error) || 'Invalid Google Drive URL.'
      };
    }

    // In non-browser environments (Node tests), return structural check
    if (typeof Image === 'undefined' || !parsed.thumbnailUrl) {
      return {
        ...parsed,
        embeddable: true,
        reachability: parsed.isPublishedWeb ? 'published_web' : 'verified_structure',
        message: `${parsed.label} detected and ready to embed.`
      };
    }

    // Lightweight client probe via Drive thumbnail endpoint:
    // Public/anyone-with-link files frequently serve a thumbnail; restricted files may fail.
    const probeResult = await new Promise((resolve) => {
      let settled = false;
      const img = new Image();
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve('timeout');
        }
      }, 3500);

      img.onload = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve('accessible');
        }
      };
      img.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve('restricted_or_unavailable');
        }
      };
      img.referrerPolicy = 'no-referrer';
      img.src = parsed.thumbnailUrl;
    });

    if (probeResult === 'accessible') {
      return {
        ...parsed,
        embeddable: true,
        reachability: 'accessible',
        message: `${parsed.label} verified! Preview is accessible for embedding.`
      };
    }

    return {
      ...parsed,
      embeddable: true,
      reachability: probeResult,
      warning: 'Preview loaded with caution — verify in the live preview below that sharing is set to "Anyone with the link can view".',
      message: `${parsed.label} detected. Check the live preview below to confirm sharing permissions.`
    };
  }

  /**
   * Validate a File object as a genuine PDF within the max size limit.
   */
  async function validatePdfFile(file, maxBytes = MAX_PDF_SIZE_BYTES) {
    if (!file) {
      return { valid: false, error: 'Please select a PDF file to upload.' };
    }

    const name = String(file.name || '');
    const mime = String(file.type || '').toLowerCase();
    const hasPdfExt = /\.pdf$/i.test(name);
    const hasPdfMime = mime === 'application/pdf' || mime === 'application/x-pdf';

    if (!hasPdfExt && !hasPdfMime) {
      return { valid: false, error: 'Invalid file format. Only PDF (.pdf) files are allowed here.' };
    }

    if (file.size <= 0) {
      return { valid: false, error: 'The selected PDF file appears to be empty (0 bytes).' };
    }

    if (file.size > maxBytes) {
      return {
        valid: false,
        error: `PDF is too large (${formatFileSize(file.size)}). Maximum allowed size is ${formatFileSize(maxBytes)}.`
      };
    }

    // Check %PDF- magic header if File.slice is available
    if (typeof file.slice === 'function') {
      try {
        const headerBuffer = await file.slice(0, 5).arrayBuffer();
        const headerBytes = new Uint8Array(headerBuffer);
        const header = String.fromCharCode.apply(null, headerBytes);
        if (!header.startsWith('%PDF-')) {
          return {
            valid: false,
            error: 'This file does not appear to be a valid PDF document (invalid PDF header).'
          };
        }
      } catch (e) {
        // If slice/arrayBuffer fails on an older browser, allow MIME/extension check to stand
      }
    }

    return {
      valid: true,
      sizeFormatted: formatFileSize(file.size)
    };
  }

  function encodeMetaHeader(meta, bodyText) {
    const cleanBody = bodyText || '';
    const cleanMeta = {};
    if (meta && typeof meta === 'object') {
      Object.keys(meta).forEach((k) => {
        if (meta[k] !== undefined && meta[k] !== null && meta[k] !== '') {
          cleanMeta[k] = meta[k];
        }
      });
    }
    if (Object.keys(cleanMeta).length === 0) return cleanBody;
    const header = `[[PTMETA|${JSON.stringify(cleanMeta)}]]`;
    return cleanBody ? `${header}\n${cleanBody}` : header;
  }

  function decodeMetaHeader(rawContent) {
    const text = String(rawContent || '');
    const match = text.match(PT_META_REGEX);
    if (!match) {
      return { meta: {}, body: text };
    }
    let meta = {};
    try {
      meta = JSON.parse(match[1]);
    } catch (e) {
      meta = {};
    }
    const body = text.replace(PT_META_REGEX, '');
    return { meta, body };
  }

  /**
   * Normalize any lesson or past_question row into a consistent UI object.
   */
  function normalizeResourceRow(row, defaults = {}) {
    if (!row) return null;
    const decoded = decodeMetaHeader(row.content);
    const meta = decoded.meta || {};

    const mediaUrl = row.media_url || meta.drive_url || null;
    const driveUrl = row.drive_url || meta.drive_url || (mediaUrl && /drive\.google\.com|docs\.google\.com/i.test(mediaUrl) ? mediaUrl : null);
    let parsedDrive = null;
    if (driveUrl) {
      parsedDrive = parseGoogleDriveUrl(driveUrl);
    }

    const sourceType = row.source_type || meta.source_type || (
      parsedDrive && parsedDrive.valid ? 'google_drive'
        : ((row.type === 'pdf' || (mediaUrl && /\.pdf(\?.*)?$/i.test(mediaUrl))) ? 'pdf_upload'
          : (mediaUrl ? (row.type === 'video' ? 'file' : 'link') : 'text'))
    );

    const driveDocType = row.drive_doc_type || meta.drive_doc_type || (parsedDrive && parsedDrive.valid ? parsedDrive.driveDocType : null);
    const embedUrl = row.embed_url || meta.embed_url || (parsedDrive && parsedDrive.valid ? parsedDrive.embedUrl : null);
    const category = row.category || meta.category || defaults.category || 'Lesson Materials';
    const status = (row.status || meta.status || 'published').toLowerCase() === 'draft' ? 'draft' : 'published';

    let mediaType = row.type || row.media_type || 'text';
    if (sourceType === 'google_drive' || sourceType === 'pdf_upload') {
      mediaType = 'pdf';
    } else if (mediaType === 'text' && mediaUrl) {
      if (/\.(jpeg|jpg|gif|png|webp|svg|bmp)(\?.*)?$/i.test(mediaUrl)) {
        mediaType = 'image';
      } else if (/\.pdf(\?.*)?$/i.test(mediaUrl)) {
        mediaType = 'pdf';
      }
    }

    return {
      ...row,
      subject: row.subject || row.topic || '',
      title: row.title || row.subtopic || '',
      category,
      source_type: sourceType,
      storage_path: row.storage_path || meta.storage_path || null,
      drive_url: driveUrl,
      embed_url: embedUrl,
      drive_doc_type: driveDocType,
      file_name: row.file_name || meta.file_name || null,
      file_size: row.file_size || meta.file_size || null,
      mime_type: row.mime_type || meta.mime_type || null,
      status,
      media_type: mediaType,
      media_url: mediaUrl || embedUrl || null,
      content: decoded.body
    };
  }

  const api = {
    MAX_PDF_SIZE_BYTES,
    RESOURCE_CATEGORIES,
    formatFileSize,
    parseGoogleDriveUrl,
    checkDriveEmbeddability,
    validatePdfFile,
    encodeMetaHeader,
    decodeMetaHeader,
    normalizeResourceRow
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.PrepTrackDocs = api;
})(typeof window !== 'undefined' ? window : globalThis);
