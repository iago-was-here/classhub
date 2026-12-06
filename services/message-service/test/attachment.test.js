const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
    MAX_ATTACHMENT_BYTES,
    contentDisposition,
    sanitizeFilename,
    validateAttachment,
    validateAttachmentId,
    validateCaption
} = require('../src/domain/attachment');
const { PayloadTooLargeError, UnsupportedMediaTypeError, ValidationError } = require('../src/domain/errors');

test('filenames lose directories, control characters and quotes', () => {
    assert.equal(sanitizeFilename('../../etc/passwd.txt'), 'passwd.txt');
    assert.equal(sanitizeFilename('C:\\Users\\ana\\trabalho final.pdf'), 'trabalho final.pdf');
    assert.equal(sanitizeFilename(' "rel\u0000atório"<1>.pdf '), 'relatório1.pdf');
    const long = sanitizeFilename(`${'a'.repeat(300)}.docx`);
    assert.equal(long.length, 200);
    assert.ok(long.endsWith('.docx'));
    assert.throws(() => sanitizeFilename(''), ValidationError);
    assert.throws(() => sanitizeFilename('..'), ValidationError);
    assert.throws(() => sanitizeFilename(undefined), ValidationError);
});

test('attachments are limited by size and extension; the MIME type comes from the extension', () => {
    assert.deepEqual(validateAttachment({ filename: 'Slides.PPTX', data: Buffer.from('x') }), {
        filename: 'Slides.PPTX',
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size: 1
    });
    assert.equal(validateAttachment({ filename: 'foto.jpeg', data: Buffer.from('x') }).mimeType, 'image/jpeg');
    assert.throws(() => validateAttachment({ filename: 'a.pdf', data: Buffer.alloc(0) }), ValidationError);
    assert.throws(() => validateAttachment({ filename: 'a.pdf', data: 'texto' }), ValidationError);
    assert.throws(() => validateAttachment({ filename: 'a.html', data: Buffer.from('x') }), UnsupportedMediaTypeError);
    assert.throws(() => validateAttachment({ filename: 'sem-extensao', data: Buffer.from('x') }), UnsupportedMediaTypeError);
    assert.throws(
        () => validateAttachment({ filename: 'a.pdf', data: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1) }),
        PayloadTooLargeError
    );
});

test('captions, attachment ids and the download header are validated', () => {
    assert.equal(validateCaption('  Lista 1 '), 'Lista 1');
    assert.equal(validateCaption(undefined), '');
    assert.throws(() => validateCaption('x'.repeat(1001)), ValidationError);
    assert.throws(() => validateAttachmentId('abc'), ValidationError);
    assert.equal(
        contentDisposition('Aula "1" ção.pdf'),
        `attachment; filename="Aula _1_ __o.pdf"; filename*=UTF-8''Aula%20%221%22%20%C3%A7%C3%A3o.pdf`
    );
});
