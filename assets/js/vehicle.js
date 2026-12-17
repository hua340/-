/* =========================================================
   作业三 · 车辆识别工作台
   图片只在浏览器内存中处理，模型权重来自仓库本地文件。
   ========================================================= */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var VEHICLES = {
    car:        { cn: '小汽车', en: 'CAR',        color: '#d17f4d' },
    bus:        { cn: '公交车', en: 'BUS',        color: '#2f4439' },
    truck:      { cn: '卡车',   en: 'TRUCK',      color: '#2d4052' },
    motorcycle: { cn: '摩托车', en: 'MOTORCYCLE', color: '#755a43' },
    bicycle:    { cn: '自行车', en: 'BICYCLE',    color: '#7d8f79' }
  };

  var MAX_BYTES = 15 * 1024 * 1024;
  var MAX_CANVAS = 1600;
  var MODEL_URL = '../assets/vendor/coco-ssd/model.json';

  var state = {
    image: null,
    objectUrl: null,
    fileName: '',
    scale: 1,
    raw: [],
    threshold: 0.3,
    model: null,
    loading: null,
    busy: false
  };

  var el = {
    input: $('imageInput'),
    drop: $('dropZone'),
    dropInner: $('dropInner'),
    holder: $('canvasHolder'),
    canvas: $('resultCanvas'),
    canvasTag: $('canvasTag'),
    detect: $('detectBtn'),
    detectLabel: $('detectLabel'),
    clear: $('clearBtn'),
    status: $('statusLine'),
    statusText: $('statusText'),
    slider: $('scoreLimit'),
    scoreOutput: $('scoreOutput'),
    empty: $('resultEmpty'),
    groups: $('resultGroups'),
    resultCount: $('resultCount'),
    totalCount: $('totalCount'),
    classCount: $('classCount'),
    bestScore: $('bestScore')
  };

  function setStatus(text, kind) {
    el.statusText.textContent = text;
    el.status.classList.remove('is-loading', 'is-ready');
    if (kind) el.status.classList.add('is-' + kind);
  }

  function setBusy(on) {
    state.busy = on;
    el.detect.disabled = on || !state.image;
    el.detectLabel.textContent = on ? '识别中…' : '开始识别';
  }

  function revokeUrl() {
    if (state.objectUrl) {
      URL.revokeObjectURL(state.objectUrl);
      state.objectUrl = null;
    }
  }

  function loadModel() {
    if (state.model) return Promise.resolve(state.model);
    if (state.loading) return state.loading;

    if (!window.tf || !window.cocoSsd) {
      var missing = new Error('识别依赖未加载，请刷新页面后重试。');
      setStatus(missing.message, 'error');
      return Promise.reject(missing);
    }

    setStatus('正在加载本地模型权重，首次约需十几秒…', 'loading');
    state.loading = window.cocoSsd
      .load({ base: 'lite_mobilenet_v2', modelUrl: MODEL_URL })
      .then(function (model) {
        state.model = model;
        setStatus('模型已就绪 · 推理在当前浏览器完成', 'ready');
        return model;
      })
      .catch(function (err) {
        state.loading = null;
        setStatus('模型加载失败：' + (err && err.message ? err.message : '请刷新重试'), 'error');
        throw err;
      });

    return state.loading;
  }

  function filtered() {
    return state.raw.filter(function (item) { return item.score >= state.threshold; });
  }

  function drawCanvas(list) {
    if (!state.image) return;

    var ctx = el.canvas.getContext('2d');
    var w = el.canvas.width;
    var h = el.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(state.image, 0, 0, w, h);

    if (!list.length) return;

    var lineWidth = Math.max(2, Math.round(w / 420));
    var fontSize = Math.max(11, Math.min(22, Math.round(w / 46)));

    list.forEach(function (item, index) {
      var meta = VEHICLES[item.class] || { en: item.class.toUpperCase(), color: '#d17f4d' };
      var x = item.box[0] * state.scale;
      var y = item.box[1] * state.scale;
      var bw = item.box[2] * state.scale;
      var bh = item.box[3] * state.scale;

      ctx.strokeStyle = meta.color;
      ctx.lineWidth = lineWidth;
      ctx.strokeRect(x, y, bw, bh);

      var label = '#' + (index + 1) + ' ' + meta.en + ' ' + item.score.toFixed(2);
      ctx.font = '700 ' + fontSize + 'px Consolas, monospace';
      var textWidth = ctx.measureText(label).width;
      var padX = fontSize * 0.45;
      var boxW = textWidth + padX * 2;
      var boxH = fontSize * 1.6;
      var labelY = y - boxH >= 0 ? y - boxH : y;

      ctx.fillStyle = '#22312a';
      ctx.fillRect(x, labelY, boxW, boxH);
      ctx.fillStyle = '#f6f0e1';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + padX, labelY + boxH / 2);
    });
  }

  function renderSummary(list) {
    var classes = {};
    var best = 0;
    list.forEach(function (item) {
      classes[item.class] = true;
      best = Math.max(best, item.score);
    });

    el.resultCount.textContent = list.length + ' FOUND';
    el.totalCount.textContent = String(list.length);
    el.classCount.textContent = String(Object.keys(classes).length);
    el.bestScore.textContent = list.length ? best.toFixed(2) : '--';
    el.canvasTag.textContent = state.image
      ? (list.length ? list.length + ' 辆 · 门槛 ≥ ' + state.threshold.toFixed(2) : '当前门槛下无车辆')
      : '等待识别';
  }

  function renderGroups(list) {
    el.groups.innerHTML = '';

    if (!state.raw.length) {
      el.empty.hidden = false;
      el.groups.hidden = true;
      el.empty.querySelector('b').textContent = '等待一张照片';
      el.empty.querySelector('span').textContent = '上传图片并点击“开始识别”，这里会列出识别到的车辆类别。';
      return;
    }

    if (!list.length) {
      el.empty.hidden = false;
      el.groups.hidden = true;
      el.empty.querySelector('b').textContent = '当前门槛下没有车辆';
      el.empty.querySelector('span').textContent = '把置信度门槛调低一点，或换一张车辆更清晰的照片。';
      return;
    }

    el.empty.hidden = true;
    el.groups.hidden = false;

    var grouped = {};
    list.forEach(function (item) {
      if (!grouped[item.class]) grouped[item.class] = [];
      grouped[item.class].push(item);
    });

    Object.keys(grouped)
      .sort(function (a, b) { return grouped[b].length - grouped[a].length; })
      .forEach(function (key) {
        var items = grouped[key];
        var meta = VEHICLES[key];
        var top = Math.max.apply(null, items.map(function (item) { return item.score; }));

        var row = document.createElement('div');
        row.className = 'result-group';

        var head = document.createElement('div');
        head.className = 'result-group-top';

        var name = document.createElement('span');
        name.className = 'class-name';
        var swatch = document.createElement('i');
        swatch.className = 'class-swatch';
        swatch.style.background = meta.color;
        name.appendChild(swatch);
        name.appendChild(document.createTextNode(meta.cn + ' / ' + meta.en));

        var count = document.createElement('span');
        count.className = 'class-count';
        count.textContent = items.length + ' BOX' + (items.length > 1 ? 'ES' : '');
        head.append(name, count);

        var track = document.createElement('div');
        track.className = 'score-track';
        var fill = document.createElement('span');
        fill.className = 'score-fill';
        fill.style.width = Math.round(top * 100) + '%';
        fill.style.background = meta.color;
        track.appendChild(fill);

        var scoreMeta = document.createElement('div');
        scoreMeta.className = 'score-meta';
        scoreMeta.textContent = '最高置信度 ' + top.toFixed(2) + ' · 门槛 ≥ ' + state.threshold.toFixed(2);

        var boxes = document.createElement('div');
        boxes.className = 'box-list';
        items.forEach(function (item, i) {
          var chip = document.createElement('span');
          chip.textContent = '#' + (i + 1) + ' ' + item.score.toFixed(2);
          boxes.appendChild(chip);
        });

        row.append(head, track, scoreMeta, boxes);
        el.groups.appendChild(row);
      });
  }

  function renderAll() {
    var list = filtered();
    drawCanvas(list);
    renderSummary(list);
    renderGroups(list);
  }

  function acceptFile(file) {
    if (!file) return;

    if (!file.type || file.type.indexOf('image/') !== 0) {
      setStatus('请选择图片文件（JPG / PNG / WEBP）。', 'error');
      return;
    }
    if (file.size > MAX_BYTES) {
      setStatus('图片超过 15 MB，请换一张小一点的照片。', 'error');
      return;
    }

    revokeUrl();
    var url = URL.createObjectURL(file);
    var image = new Image();

    image.onload = function () {
      state.image = image;
      state.objectUrl = url;
      state.fileName = file.name;
      state.raw = [];

      var ratio = Math.min(1, MAX_CANVAS / Math.max(image.naturalWidth, image.naturalHeight));
      state.scale = ratio;
      el.canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      el.canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));

      el.dropInner.hidden = true;
      el.holder.hidden = false;
      el.detect.disabled = false;
      el.clear.disabled = false;

      setStatus('图片已载入 · ' + image.naturalWidth + ' × ' + image.naturalHeight + ' · 点击开始识别', state.model ? 'ready' : '');
      renderAll();
    };

    image.onerror = function () {
      URL.revokeObjectURL(url);
      setStatus('图片解码失败，请改用 JPG、PNG 或 WEBP 格式。', 'error');
    };

    image.src = url;
  }

  function clearImage() {
    revokeUrl();
    state.image = null;
    state.fileName = '';
    state.raw = [];
    state.scale = 1;

    el.input.value = '';
    el.dropInner.hidden = false;
    el.holder.hidden = true;
    el.detect.disabled = true;
    el.clear.disabled = true;
    el.canvasTag.textContent = '等待识别';

    setStatus(state.model ? '模型已就绪 · 等待一张照片' : '模型待加载 · 首次识别读取本地权重，请稍候', state.model ? 'ready' : '');
    renderAll();
  }

  async function detect() {
    if (!state.image || state.busy) return;

    setBusy(true);
    setStatus('正在读取图片并运行车辆检测…', 'loading');

    try {
      var model = await loadModel();
      var predictions = await model.detect(state.image, 20, 0.2);
      state.raw = predictions
        .filter(function (p) { return Object.prototype.hasOwnProperty.call(VEHICLES, p.class); })
        .map(function (p) {
          return {
            class: p.class,
            score: p.score,
            box: p.bbox.slice()
          };
        })
        .sort(function (a, b) { return b.score - a.score; });

      renderAll();

      if (state.raw.length) {
        setStatus('识别完成 · 找到 ' + state.raw.length + ' 个车辆目标', 'ready');
      } else {
        setStatus('识别完成 · 没有检测到列出的车辆类别', 'ready');
      }
    } catch (err) {
      setStatus('识别失败：' + (err && err.message ? err.message : '请刷新页面后重试'), 'error');
    } finally {
      setBusy(false);
    }
  }

  el.input.addEventListener('change', function (event) {
    acceptFile(event.target.files && event.target.files[0]);
    event.target.value = '';
  });

  ['dragenter', 'dragover'].forEach(function (type) {
    el.drop.addEventListener(type, function (event) {
      event.preventDefault();
      el.drop.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach(function (type) {
    el.drop.addEventListener(type, function (event) {
      event.preventDefault();
      el.drop.classList.remove('is-dragover');
    });
  });

  el.drop.addEventListener('drop', function (event) {
    var files = event.dataTransfer && event.dataTransfer.files;
    if (files && files.length) acceptFile(files[0]);
  });

  el.detect.addEventListener('click', detect);
  el.clear.addEventListener('click', clearImage);

  el.slider.addEventListener('input', function () {
    state.threshold = Number(el.slider.value) / 100;
    el.scoreOutput.textContent = '≥ ' + state.threshold.toFixed(2);
    if (state.raw.length) renderAll();
  });

  window.addEventListener('beforeunload', revokeUrl);
})();
