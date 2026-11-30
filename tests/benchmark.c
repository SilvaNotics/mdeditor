#include "mdeditor.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

int main(void)
{
    static const char block[] =
        "# Markdown benchmark\n\n"
        "A paragraph with **bold**, *emphasis*, `code`, and a [link](https://example.com).\n\n"
        "- [x] A task\n- [ ] Another task\n\n"
        "| Feature | Status |\n|---------|--------|\n| Tables  | Ready  |\n\n"
        "Inline math $x^2$ and a block equation:\n\n$$\n\\sum_{n=1}^N n\n$$\n\n"
        "```mermaid\nflowchart LR\n A --> B\n```\n\n";
    const size_t block_len = sizeof block - 1;
    const size_t repeats = 1024 * 1024 / block_len;
    const size_t input_len = repeats * block_len;
    const unsigned runs = 50;
    char *input = malloc(input_len);
    if (!input)
        return 1;
    for (size_t index = 0; index < repeats; ++index)
        memcpy(input + index * block_len, block, block_len);

    const clock_t start = clock();
    size_t output_len = 0;
    for (unsigned run = 0; run < runs; ++run) {
        mdeditor_buffer html;
        int status = mdeditor_render(input, input_len, 1, &html);
        if (status != MDEDITOR_OK) {
            fprintf(stderr, "%s\n", mdeditor_error(status));
            free(input);
            return 1;
        }
        output_len = html.len;
        mdeditor_free(html.data);
    }
    const clock_t end = clock();
    free(input);
    if (start == (clock_t)-1 || end == (clock_t)-1 || start >= end)
        return 1;
    double seconds = (double)(end - start) / CLOCKS_PER_SEC;
    printf("%u renders of %zu input bytes (%zu output bytes each)\n"
           "%.2f ms/render, %.1f MiB/s\n",
           runs, input_len, output_len, 1000.0 * seconds / runs,
           (double)runs * (double)input_len / (1024 * 1024) / seconds);
    return 0;
}
