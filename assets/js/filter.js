// PC一覧のシステム絞り込み + テキスト検索（素のJS、依存なし）
(function () {
  var systemSelect = document.getElementById('pc-system');
  var cards = document.querySelectorAll('.pc-card');
  var search = document.getElementById('pc-search');
  var count = document.getElementById('pc-count');
  var empty = document.getElementById('pc-empty');

  function apply() {
    var activeSystem = systemSelect.value;
    var keyword = (search.value || '').trim().toLowerCase();
    var visible = 0;
    cards.forEach(function (card) {
      var matchSystem = !activeSystem || card.dataset.system === activeSystem;
      var matchKeyword = !keyword ||
        card.dataset.search.toLowerCase().indexOf(keyword) !== -1;
      var show = matchSystem && matchKeyword;
      card.hidden = !show;
      if (show) visible++;
    });
    count.textContent = visible;
    empty.hidden = visible !== 0;
  }

  systemSelect.addEventListener('change', apply);
  search.addEventListener('input', apply);
})();
