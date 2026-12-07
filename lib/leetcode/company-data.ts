/**
 * Company targeting data.
 *
 * LeetCode's own company tags are Premium-only, so for free accounts the
 * candidate pool is steered by these focus profiles plus a curated set of
 * well-known company-asked problems. Curated slugs are validated against
 * the catalog at seed time — unknown slugs are dropped, never invented.
 */

export interface CompanyProfile {
  name: string;
  focusTags: string[];
  problemSlugs: string[];
}

export const COMPANY_PROFILES: Record<string, CompanyProfile> = {
  google: {
    name: "Google",
    focusTags: ["graph", "dynamic-programming", "string", "tree", "trie"],
    problemSlugs: [
      "word-ladder",
      "accounts-merge",
      "course-schedule",
      "sudoku-solver",
      "trapped-rain-water",
      "edit-distance",
      "binary-tree-maximum-path-sum",
      "shortest-path-to-get-all-keys",
      "minimum-window-substring",
      "decode-ways",
      "regenerate-tree",
      "number-of-islands",
    ],
  },
  amazon: {
    name: "Amazon",
    focusTags: ["array", "tree", "dynamic-programming", "heap", "hash-table"],
    problemSlugs: [
      "lru-cache",
      "number-of-islands",
      "valid-parentheses",
      "search-in-rotated-sorted-array",
      "container-with-most-water",
      "median-of-two-sorted-arrays",
      "flood-fill",
      "rotting-oranges",
      "minimum-window-substring",
      "copy-list-with-random-pointer",
      "two-sum",
      "product-of-array-except-self",
    ],
  },
  meta: {
    name: "Meta",
    focusTags: ["graph", "string", "tree", "array", "dynamic-programming"],
    problemSlugs: [
      "add-two-numbers",
      "longest-substring-without-repeating-characters",
      "range-sum-query-2d-immutable",
      "copy-list-with-random-pointer",
      "evaluate-division",
      "asteroid-collision",
      "valid-palindrome-ii",
      "subarray-sum-equals-k",
      "best-time-to-buy-and-sell-stock",
      "group-anagrams",
      "lowest-common-ancestor-of-a-binary-tree",
      "binary-tree-right-side-view",
    ],
  },
  microsoft: {
    name: "Microsoft",
    focusTags: ["array", "matrix", "dynamic-programming", "tree", "string"],
    problemSlugs: [
      "set-matrix-zeroes",
      "spiral-matrix",
      "insert-interval",
      "convert-bst-to-greater-tree",
      "permutations",
      "combination-sum",
      "jump-game",
      "number-of-islands",
      "longest-common-subsequence",
      "word-search",
      "reverse-linked-list",
      "squares-of-a-sorted-array",
    ],
  },
  apple: {
    name: "Apple",
    focusTags: ["array", "string", "dynamic-programming", "tree"],
    problemSlugs: [
      "3sum",
      "product-of-array-except-self",
      "maximum-subarray",
      "string-to-integer-atoi",
      "group-anagrams",
      "valid-palindrome",
      "linked-list-cycle",
      "reverse-linked-list-ii",
      "binary-tree-inorder-traversal",
      "climbing-stairs",
      "count-primes",
      "merge-two-sorted-lists",
    ],
  },
  netflix: {
    name: "Netflix",
    focusTags: ["array", "string", "dynamic-programming", "graph"],
    problemSlugs: [
      "lru-cache",
      "design-twitter",
      "longest-palindromic-substring",
      "merge-intervals",
      "basic-calculator",
      "trapping-rain-water",
      "serialize-and-deserialize-binary-tree",
      "word-break",
      "partition-equal-subset-sum",
      "course-schedule-ii",
      "find-median-from-data-stream",
      "reorder-list",
    ],
  },
  linkedin: {
    name: "LinkedIn",
    focusTags: ["array", "hash-table", "tree", "graph", "string"],
    problemSlugs: [
      "top-k-frequent-elements",
      "two-sum",
      "group-anagrams",
      "binary-tree-level-order-traversal",
      "clone-graph",
      "lru-cache",
      "find-the-duplicate-number",
      "maximum-product-subarray",
      "valid-anagram",
      "add-two-numbers-ii",
      "reverse-words-in-a-string",
      "counting-bits",
    ],
  },
  uber: {
    name: "Uber",
    focusTags: ["graph", "dynamic-programming", "array", "tree", "string"],
    problemSlugs: [
      "wheel-of-fortune",
      "number-of-islands",
      "minimum-cost-to-connect-all-points",
      "course-schedule",
      "largest-divisible-subset",
      "sherlock-and-anagrams",
      "insert-delete-getrandom-o1",
      "word-ladder-ii",
      "decode-string",
      "longest-common-subsequence",
      "maximal-square",
      "satisfiability-of-equality-equations",
    ],
  },
};

export function companySlugFor(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function companyProfileFor(name: string | null | undefined) {
  if (!name) return undefined;
  return COMPANY_PROFILES[companySlugFor(name)];
}
