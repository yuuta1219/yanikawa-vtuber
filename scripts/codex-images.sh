#!/bin/zsh
# Codex に VTuber 用の絵を描いてもらう（yanikaji の scripts/codex-images.sh と同じ流れ）。
#   scripts/codex-images.sh <絵のフォルダ> <番号:ファイル名:参考画像（空白区切り）> ...
# 例: scripts/codex-images.sh art "1:01-base:ref-buddy.png ref-world.png ref-normal.png"
#     scripts/codex-images.sh art 2:02-mouth-half:ref-base.png 3:03-mouth-open:ref-base.png
# 参考画像は、書いたものだけを渡す（差分は土台の1枚だけを見せたほうが、ずれが小さい）。
set -u
d=$1; shift
cd $d || exit 1
for job in "$@"; do
  n=${job%%:*}; rest=${job#*:}; f=${rest%%:*}; ref=${rest#*:}; [ "$ref" = "$rest" ] && ref=""
  imgs=(); for r in ${=ref}; do [ -f $r ] && imgs+=(--image $r); done
  (
    echo "PROMPT.md を読んで、その指示どおりに画像を作って保存して。今回の担当: $n 番（$f.png）だけ。すでにあるファイルは飛ばす。" \
      | codex exec --skip-git-repo-check -s workspace-write -C . "${imgs[@]}" - > codex-$n.log 2>&1
    if grep -q "usage limit" codex-$n.log; then echo "上限: $n $f"; elif [ -f $f.png ]; then echo "できた: $f.png"; else echo "失敗: $n $f（codex-$n.log を見る）"; fi
  ) &
done
wait
echo "全部おわり。できた絵は必ず目で見て確かめる"
