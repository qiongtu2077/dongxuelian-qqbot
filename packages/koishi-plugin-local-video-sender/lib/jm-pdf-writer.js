"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.JmPdfSizeError = exports.JM_MAX_PDF_BYTES = void 0;
exports.createJmPdfWriter = createJmPdfWriter;
/**
 * MODULE: JPEG 页面 PDF 写入器。
 * 职责: 将 JPEG 页面按顺序流式写入单份 PDF，逐页落盘以控制内存占用。
 * 边界: 不解码图片、不访问网络；仅支持本功能生成的 8 位 RGB JPEG 页面。
 * 状态: 每个实例独占一个文件句柄，finish 或 close 后不可继续写入。
 */
const fs = require('fs/promises');
// 和视频上传限制一样，按十进制 MB 计算整份文件的大小。
exports.JM_MAX_PDF_BYTES = 500000000;
// 整份 PDF 超限时直接终止提取，不触发单页重试。
class JmPdfSizeError extends Error {
    // 只向用户展示文件上限，不包含临时目录或下载信息。
    constructor(maxBytes) {
        super(`PDF 大小超过 ${maxBytes / 1000000} MB 上限，已停止提取`);
    }
}
exports.JmPdfSizeError = JmPdfSizeError;
// 对象编号固定分配：1 为目录、2 为页面树，第 n 页依次占用图片、内容流和页面对象。
const CATALOG_NUMBER = 1;
const PAGES_NUMBER = 2;
const PAGE_OBJECT_STRIDE = 3;
const FIRST_PAGE_OBJECT_NUMBER = 3;
// --- PDF 流式写入 --- //
// 将 PDF 对象文本转换为单字节编码，保证偏移量与实际写入一致。
function latin1(text) {
    return Buffer.from(text, 'latin1');
}
// 创建流式 PDF 写入器；页面按 MediaBox 等比铺满，文件在 finish 前保持未完成状态。
async function createJmPdfWriter(filePath, maxBytes = exports.JM_MAX_PDF_BYTES) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > exports.JM_MAX_PDF_BYTES)
        throw new RangeError('PDF 大小上限无效');
    const handle = await fs.open(filePath, 'w');
    const offsets = [];
    let offset = 0;
    let pages = 0;
    let closed = false;
    // 所有图片和 PDF 结构都在落盘前检查，恰好达到上限仍可写入。
    async function writeBytes(chunk) {
        if (offset + chunk.length > maxBytes)
            throw new JmPdfSizeError(maxBytes);
        let written = 0;
        while (written < chunk.length) {
            const result = await handle.write(chunk, written, chunk.length - written);
            written += result.bytesWritten;
        }
        offset += chunk.length;
    }
    // 写入 PDF 结构文本并计入总字节数。
    async function writeText(text) {
        await writeBytes(latin1(text));
    }
    // 记录对象起点，供文末交叉引用表使用。
    async function beginObject(number) {
        offsets[number - 1] = offset;
        await writeText(`${number} 0 obj\n`);
    }
    // 初始化阶段尚未将句柄交给调用方，写入失败时需在此关闭。
    try {
        await writeText('%PDF-1.4\n');
        await writeBytes(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    }
    catch (error) {
        await handle.close();
        throw error;
    }
    // 禁止在结束或中止后再次写入。
    async function assertOpen() {
        if (closed)
            throw new Error('PDF 写入器已关闭');
    }
    return {
        // 按序写入 JPEG 图像、绘制指令和对应的页面对象。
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
