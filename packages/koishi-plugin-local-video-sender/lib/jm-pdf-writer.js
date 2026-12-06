"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createJmPdfWriter = createJmPdfWriter;
/**
 * MODULE: JPEG 页面 PDF 写入器。
 * 职责: 将 JPEG 页面按顺序流式写入单份 PDF，逐页落盘以控制内存占用。
 * 边界: 不解码图片、不访问网络；仅支持本功能生成的 8 位 RGB JPEG 页面。
 * 状态: 每个实例独占一个文件句柄，finish 或 close 后不可继续写入。
 */
const fs = require('fs/promises');
// 对象编号固定分配：1 为目录、2 为页面树，第 n 页依次占用图片、内容流和页面对象。
const CATALOG_NUMBER = 1;
const PAGES_NUMBER = 2;
const PAGE_OBJECT_STRIDE = 3;
const FIRST_PAGE_OBJECT_NUMBER = 3;
function latin1(text) {
    return Buffer.from(text, 'latin1');
}
// 创建流式 PDF 写入器；页面按 MediaBox 等比铺满，文件在 finish 前保持未完成状态。
async function createJmPdfWriter(filePath) {
    const handle = await fs.open(filePath, 'w');
    const offsets = [];
    let offset = 0;
    let pages = 0;
    let closed = false;
    async function writeBytes(chunk) {
        let written = 0;
        while (written < chunk.length) {
            const result = await handle.write(chunk, written, chunk.length - written);
            written += result.bytesWritten;
        }
        offset += chunk.length;
    }
    async function writeText(text) {
        await writeBytes(latin1(text));
    }
    async function beginObject(number) {
        offsets[number - 1] = offset;
        await writeText(`${number} 0 obj\n`);
    }
    await writeText('%PDF-1.4\n');
    await writeBytes(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    async function assertOpen() {
        if (closed)
            throw new Error('PDF 写入器已关闭');
    }
    return {
        async addPage(page) {
            await assertOpen();
            if (!page.data.length || !Number.isInteger(page.width) || !Number.isInteger(page.height) || page.width <= 0 || page.height <= 0) {
                throw new Error('PDF 页面数据无效');
            }
            const imageNumber = FIRST_PAGE_OBJECT_NUMBER + pages * PAGE_OBJECT_STRIDE;
            const contentNumber = imageNumber + 1;
            const pageNumber = imageNumber + 2;
            await beginObject(imageNumber);
            await writeText(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.data.length} >>\nstream\n`);
            await writeBytes(page.data);
            await writeText('\nendstream\nendobj\n');
            const stream = `q ${page.width} 0 0 ${page.height} 0 0 cm /Im0 Do Q`;
            await beginObject(contentNumber);
            await writeText(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
            await beginObject(pageNumber);
            await writeText(`<< /Type /Page /Parent ${PAGES_NUMBER} 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /XObject << /Im0 ${imageNumber} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${contentNumber} 0 R >>\nendobj\n`);
            pages += 1;
        },
        // 补写页面树、目录和交叉引用表后关闭文件，返回最终页数与字节数。
        async finish() {
            await assertOpen();
            if (!pages)
                throw new Error('PDF 没有任何页面');
            const kids = [];
            for (let index = 0; index < pages; index += 1)
                kids.push(`${FIRST_PAGE_OBJECT_NUMBER + 2 + index * PAGE_OBJECT_STRIDE} 0 R`);
            await beginObject(PAGES_NUMBER);
            await writeText(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>\nendobj\n`);
            await beginObject(CATALOG_NUMBER);
            await writeText(`<< /Type /Catalog /Pages ${PAGES_NUMBER} 0 R >>\nendobj\n`);
            const objectCount = FIRST_PAGE_OBJECT_NUMBER - 1 + pages * PAGE_OBJECT_STRIDE;
            const xrefOffset = offset;
            await writeText(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
            for (let index = 0; index < objectCount; index += 1) {
                await writeText(`${String(offsets[index]).padStart(10, '0')} 00000 n \n`);
            }
            await writeText(`trailer\n<< /Size ${objectCount + 1} /Root ${CATALOG_NUMBER} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
            await handle.close();
            closed = true;
            return { bytes: offset, pages };
        },
        // 中止时仅关闭句柄，由调用方负责删除未完成的文件。
        async close() {
            if (closed)
                return;
            closed = true;
            await handle.close();
        },
    };
}
