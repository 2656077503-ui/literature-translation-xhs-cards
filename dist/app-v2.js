const services = {
  'bilingual': {
    title: '中英双语对照'
  },
  'zh-en': {
    title: '中文译英文'
  },
  'en-zh-figures': {
    title: '英文译中文'
  }
};

const apiBase = (window.XHS_API_BASE || '.').replace(/\/$/, '');

const select = document.querySelector('#service-select');
const fileInput = document.querySelector('#paper-file');
const fileResult = document.querySelector('#file-result');
const generateButton = document.querySelector('#generate-result');
const resultsStatus = document.querySelector('#results-status');
const downloadLink = document.querySelector('#download-result');
let validFile = null;
let apiReady = false;
let maxFileBytes = 5 * 1024 * 1024;
let outputUrl = null;
let isGenerating = false;
let resultError = '';

function clearResult() {
  if (outputUrl) URL.revokeObjectURL(outputUrl);
  outputUrl = null;
  downloadLink.hidden = true;
  downloadLink.removeAttribute('href');
}

function updateReady() {
  generateButton.disabled = !validFile || !apiReady || isGenerating;
  if (isGenerating) resultsStatus.textContent = '正在翻译并生成 PDF，请保持页面打开……';
  else if (outputUrl) resultsStatus.textContent = '结果已生成。点击下方链接下载，并对照原稿核对译文。';
  else if (!apiReady) resultsStatus.textContent = '翻译服务暂不可用，页面会自动重试。已选文件会保留，请稍候。';
  else if (resultError) resultsStatus.textContent = resultError;
  else if (!validFile) resultsStatus.textContent = '请先选择并检查文件。';
  else resultsStatus.textContent = '材料已就绪，可以生成结果。';
}

function resetForServiceChange() {
  clearResult();
  resultError = '';
  updateReady();
}

select.addEventListener('change', resetForServiceChange);
fileInput.addEventListener('change', () => {
  validFile = null;
  clearResult();
  resultError = '';
  fileResult.textContent = '';
  fileResult.classList.remove('error');
  updateReady();
});
updateReady();

async function checkHealth() {
  try {
    const response = await fetch(`${apiBase}/api/health`, {cache: 'no-store'});
    const data = response.ok ? await response.json() : null;
    apiReady = Boolean(data?.ready);
    if (apiReady) {
      resultError = '';
      if (Number.isFinite(data.max_file_bytes)) maxFileBytes = data.max_file_bytes;
      document.querySelector('#upload-limits').textContent =
        `仅支持可选中、可复制文字的 PDF，最多 ${data.max_pages || 20} 页、${Math.floor(maxFileBytes / 1024 / 1024)} MB。扫描版 PDF、Word 和图片暂不支持；无法识别的材料会提示转人工。`;
    }
  } catch (_) {
    apiReady = false;
  }
  updateReady();
}

checkHealth();
setInterval(checkHealth, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkHealth();
});

document.querySelector('#check-file').addEventListener('click', async () => {
  validFile = null;
  clearResult();
  resultError = '';
  fileResult.classList.remove('error');
  const file = fileInput.files?.[0];
  if (!file) {
    fileResult.textContent = '请先选择一个文件。';
    fileResult.classList.add('error');
  } else if (file.size > maxFileBytes) {
    fileResult.textContent = `文件超过 ${Math.floor(maxFileBytes / 1024 / 1024)} MB，请选择较小的文件。`;
    fileResult.classList.add('error');
  } else {
    const suffix = file.name.toLowerCase().split('.').pop();
    if (suffix !== 'pdf') {
      fileResult.textContent = '目前仅支持可提取文字的 PDF。请勿上传 Word 或图片。';
      fileResult.classList.add('error');
    } else {
      validFile = file;
      fileResult.textContent = `已选择：${file.name}（${(file.size / 1024 / 1024).toFixed(2)} MB）。`;
      document.querySelector('#results').scrollIntoView({behavior: 'smooth'});
    }
  }
  updateReady();
});

async function pdfFromResponse(response) {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (data.code === 'SERVICE_FORBIDDEN') {
      apiReady = false;
      throw new Error('云端服务暂不可用，页面会自动重试。请稍后再生成。');
    }
    throw new Error(data.error || `生成失败（HTTP ${response.status}）。`);
  }
  const blob = await response.blob();
  if (blob.type !== 'application/pdf' || blob.size < 100) throw new Error('服务器没有返回有效 PDF。');
  return blob;
}

async function waitForResult(jobId) {
  const deadline = Date.now() + 16 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    const response = await fetch(`${apiBase}/api/jobs/${encodeURIComponent(jobId)}`, {cache: 'no-store'});
    if (response.status === 202) continue;
    return pdfFromResponse(response);
  }
  throw new Error('处理时间较长，请稍后重新上传文件。');
}

generateButton.addEventListener('click', async () => {
  if (!validFile || !apiReady || isGenerating) return;
  isGenerating = true;
  resultError = '';
  clearResult();
  updateReady();
  let jobId = null;
  try {
    const response = await fetch(`${apiBase}/api/generate?service=${encodeURIComponent(select.value)}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/octet-stream',
                'X-Upload-Filename': encodeURIComponent(validFile.name)},
      body: validFile
    });
    let result;
    if (response.status === 202) {
      const job = await response.json();
      if (!job.job_id) throw new Error('服务器没有返回任务编号，请稍后重试。');
      jobId = job.job_id;
      result = await waitForResult(jobId);
    } else {
      result = await pdfFromResponse(response);
    }
    outputUrl = URL.createObjectURL(result);
    downloadLink.href = outputUrl;
    downloadLink.download = `文献翻译_${services[select.value].title}.pdf`;
    downloadLink.hidden = false;
  } catch (error) {
    resultError = error.message || '生成失败，请稍后重试。';
  } finally {
    if (jobId) fetch(`${apiBase}/api/jobs/${encodeURIComponent(jobId)}`, {method: 'DELETE'}).catch(() => {});
    isGenerating = false;
    updateReady();
  }
});

window.addEventListener('beforeunload', clearResult);
