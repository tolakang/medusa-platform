#!/usr/bin/env bash
# CI matrices for the apps a change touches (TASKS T-02).
#
#   scripts/test/ci-matrix.sh <base-ref | --all>
#
# Prints two lines for $GITHUB_OUTPUT:
#   verify=["ecommerce/backend","ecommerce/storefront",…]
#   http=[{"backend":"ecommerce/backend","shard":"1/2"},…]
# Each is [] when nothing is affected. HTTP-test parts come from
# scripts/test/ci-apps.txt.
set -euo pipefail
cd "$(dirname "$0")/../.."

AFFECTED=$(scripts/test/affected.sh "$1")

V=""; H=""
for A in $AFFECTED; do
  V="$V,\"$A\""
  N=$(awk -v a="$A" '$1 == a {print $2}' scripts/test/ci-apps.txt)
  case "$N" in
    ''|-) ;;
    *) for i in $(seq 1 "$N"); do H="$H,{\"backend\":\"$A\",\"shard\":\"$i/$N\"}"; done ;;
  esac
done
echo "verify=[${V#,}]"
echo "http=[${H#,}]"
