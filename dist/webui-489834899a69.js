// src/sticker-batch.ts
var STICKER_TAG_BATCH = { min: 1, max: 10, defaultSize: 4 };
function isStickerTagBatchSize(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= STICKER_TAG_BATCH.min && value <= STICKER_TAG_BATCH.max;
}

// webui/icons-data.ts
var NORI_MINI_MAX_PX = 18;
var NORI_ICONS = {
  "nori-bell": { std: [["M39 183Q60 150 59 109C57 25 189 18 193 104Q196 144 221 176Q123 192 39 183Z", "0.22"], ["M49 108C47 13 197 7 202 103Q205 145 228 173Q237 186 222 188Q124 203 36 192Q22 190 30 178Q52 147 49 108ZM67 108Q69 147 52 176Q122 183 204 172Q185 142 184 104C181 33 66 38 67 108Z"], ["M115 24C115 11 134 10 134 23L135 48L116 49ZM89 191L107 192C111 232 155 230 155 190L173 189C173 253 93 256 89 191Z"], ["M16 81Q22 48 49 29C59 22 69 37 59 44Q38 59 34 84C32 96 14 93 16 81ZM194 40C183 34 192 18 203 24Q229 40 239 73C243 85 225 90 222 78Q215 54 194 40ZM88 110Q87 91 102 78C110 71 121 83 113 90Q104 98 104 111C104 122 88 121 88 110Z"]], mini: [["M34 183Q58 150 56 107C54 18 194 13 198 102Q200 143 224 177Q123 191 34 183Z", "0.22"], ["M45 107C43 5 204 0 209 102Q211 143 233 171Q244 187 226 189Q123 204 31 194Q14 192 24 177Q47 145 45 107ZM67 107Q68 147 51 174Q126 181 207 170Q189 141 187 103C184 31 65 35 67 107Z"], ["M113 20C113 5 136 4 136 19L137 41L114 42ZM84 192L106 193C109 231 154 229 155 191L177 190C177 258 87 261 84 192Z"], ["M9 76Q14 43 44 21C56 12 69 30 57 39Q36 54 31 80C28 94 6 91 9 76ZM198 35C185 27 196 9 209 16Q238 33 247 68C251 82 230 88 226 74Q218 47 198 35Z"]] },
  "nori-bloom-check": { std: [["M100 34C116 7 165 12 175 42C205 34 236 73 222 100C249 116 244 165 214 175C222 205 183 236 156 222C140 249 91 244 81 214C51 222 20 183 34 156C7 140 12 91 42 81C34 51 73 20 100 34Z", "0.22"], ["M100 34C116 7 165 12 175 42C205 34 236 73 222 100C249 116 244 165 214 175C222 205 183 236 156 222C140 249 91 244 81 214C51 222 20 183 34 156C7 140 12 91 42 81C34 51 73 20 100 34ZM106 52C83 33 44 64 59 90C29 92 24 142 52 150C33 173 64 212 90 197C92 227 142 232 150 204C173 223 212 192 197 166C227 164 232 114 204 106C223 83 192 44 166 59C164 29 114 24 106 52Z"], ["M71 134C61 124 73 111 84 119Q101 132 115 149Q148 110 181 86C192 78 202 90 192 100Q154 134 125 172Q116 183 107 172Q92 152 71 134Z"]], mini: [["M79 42C93 11 147 7 165 36C197 28 234 67 223 99C250 120 241 173 210 184C210 218 164 245 135 227C109 249 59 229 55 195C22 188 6 137 30 113C15 83 45 38 79 42Z", "0.22"], ["M79 42C93 11 147 7 165 36C197 28 234 67 223 99C250 120 241 173 210 184C210 218 164 245 135 227C109 249 59 229 55 195C22 188 6 137 30 113C15 83 45 38 79 42ZM90 62C61 54 35 92 53 116C28 134 42 178 72 179C71 210 113 227 133 204C156 224 196 201 191 171C220 166 227 120 201 106C215 79 184 45 156 57C144 30 98 33 90 62Z"], ["M69 135C58 123 73 107 85 117L114 146Q145 108 176 84C189 74 203 90 191 102Q155 135 124 172Q115 183 105 172Z"]] },
  "nori-bloom-gear": { std: [["M104 47C119 43 111 17 131 16Q140 16 149 18C168 22 155 46 168 54C182 61 194 37 209 51Q216 57 221 65C232 81 205 89 209 104C213 119 239 111 240 131Q240 140 238 149C234 168 210 155 202 168C195 182 219 194 205 209Q199 216 191 221C175 232 167 205 152 209C137 213 145 239 125 240Q116 240 107 238C88 234 101 210 88 202C74 195 62 219 47 205Q40 199 35 191C24 175 51 167 47 152C43 137 17 145 16 125Q16 116 18 107C22 88 46 101 54 88C61 74 37 62 51 47Q57 40 65 35C81 24 89 51 104 47Z", "0.22"], ["M104 47C119 43 111 17 131 16Q140 16 149 18C168 22 155 46 168 54C182 61 194 37 209 51Q216 57 221 65C232 81 205 89 209 104C213 119 239 111 240 131Q240 140 238 149C234 168 210 155 202 168C195 182 219 194 205 209Q199 216 191 221C175 232 167 205 152 209C137 213 145 239 125 240Q116 240 107 238C88 234 101 210 88 202C74 195 62 219 47 205Q40 199 35 191C24 175 51 167 47 152C43 137 17 145 16 125Q16 116 18 107C22 88 46 101 54 88C61 74 37 62 51 47Q57 40 65 35C81 24 89 51 104 47ZM110 63C88 69 77 47 73 50Q68 53 64 58C60 61 79 77 69 95C58 115 35 107 34 112Q33 118 33 124C32 129 57 127 63 146C69 168 47 179 50 183Q53 188 58 192C61 196 77 177 95 187C115 198 107 221 112 222Q118 223 124 223C129 224 127 199 146 193C168 187 179 209 183 206Q188 203 192 198C196 195 177 179 187 161C198 141 221 149 222 144Q223 138 223 132C224 127 199 129 193 110C187 88 209 77 206 73Q203 68 198 64C195 60 179 79 161 69C141 58 149 35 144 34Q138 33 132 33C127 32 129 57 110 63Z"], ["M105 106C103 78 134 72 142 99C168 89 183 117 160 132C178 154 156 177 134 160C119 184 90 170 100 143C72 136 77 105 105 106ZM113 128A15 15 0 1 0 143 128A15 15 0 1 0 113 128Z"]], mini: [["M97 50C117 42 106 15 131 14Q144 14 157 18C181 25 162 48 180 62C197 75 215 52 228 74Q235 85 238 98C243 122 214 118 211 140C208 162 237 165 225 187Q219 199 209 208C190 225 180 198 159 206C139 214 150 241 125 242Q112 242 99 238C75 231 94 208 76 194C59 181 41 204 28 182Q21 171 18 158C13 134 42 138 45 116C48 94 19 91 31 69Q37 57 47 48C66 31 76 58 97 50Z", "0.22"], ["M97 50C117 42 106 15 131 14Q144 14 157 18C181 25 162 48 180 62C197 75 215 52 228 74Q235 85 238 98C243 122 214 118 211 140C208 162 237 165 225 187Q219 199 209 208C190 225 180 198 159 206C139 214 150 241 125 242Q112 242 99 238C75 231 94 208 76 194C59 181 41 204 28 182Q21 171 18 158C13 134 42 138 45 116C48 94 19 91 31 69Q37 57 47 48C66 31 76 58 97 50ZM104 69C81 80 63 59 59 64Q53 70 49 76C45 81 70 94 65 119C63 145 36 150 38 156Q40 164 44 171C46 176 69 161 89 178C110 193 101 219 107 220Q115 222 123 222C129 223 128 196 152 187C175 176 193 197 197 192Q203 186 207 180C211 175 186 162 191 137C193 111 220 106 218 100Q216 92 212 85C210 80 187 95 167 78C146 63 155 37 149 36Q141 34 133 34C127 33 128 60 104 69Z"], ["M104 107C106 81 133 77 142 100C166 94 180 117 160 133C174 155 153 175 134 159C117 180 92 168 99 143C76 133 79 109 104 107ZM110 128A18 18 0 1 0 146 128A18 18 0 1 0 110 128Z"]] },
  "nori-broom": { std: [["M18 177Q57 178 79 125Q96 86 124 93L163 126Q141 159 140 232Q60 229 18 177Z", "0.22"], ["M113 89L192 13C211 -5 244 24 226 45L158 132L144 120L212 34C219 25 211 20 204 27L126 103Z"], ["M12 171C37 165 53 161 70 121Q86 82 117 80Q125 79 131 85L170 119Q177 125 172 135C151 172 147 197 150 230Q152 244 137 242C80 238 28 212 9 185Q2 174 12 171ZM33 185C56 205 97 218 131 222Q128 172 153 130L116 99C103 101 94 110 87 129Q71 172 33 185Z"], ["M80 117L91 103L157 156L151 174ZM60 203Q77 195 87 177C93 167 107 176 101 186Q92 203 74 215ZM94 219Q108 208 113 195C117 184 132 190 128 201Q122 218 110 227Z"], ["M56 35Q60 24 64 35Q68 55 88 59Q99 63 89 67Q69 72 66 92Q62 103 58 92Q53 73 34 69Q23 65 33 61Q52 56 56 35Z"]], mini: [["M17 179Q58 174 76 124Q89 90 119 89L166 130Q141 163 142 233Q69 232 17 179Z", "0.26"], ["M108 86L191 13C216 -7 249 23 228 49L161 134L142 118L211 34L209 31L124 105Z"], ["M14 167Q46 162 63 122Q84 73 119 76Q127 76 133 82L173 118Q181 125 175 137Q148 180 154 229Q156 249 137 246C81 240 31 217 8 188Q-2 171 14 167ZM42 184Q81 214 129 219Q127 174 151 132L116 100Q99 102 86 132Q70 172 42 184Z"], ["M74 116L88 99L159 156L152 179ZM75 211Q93 199 102 180C109 167 127 177 121 190Q112 211 94 222Z"], ["M50 30Q55 18 60 30Q64 47 81 51Q93 56 81 61Q64 65 61 83Q56 95 51 83Q46 66 29 62Q17 57 29 52Q46 48 50 30Z"]] },
  "nori-chats": { std: [["M78 169Q75 201 116 201L148 200L202 229L198 198Q234 195 234 161L233 111Q232 81 189 84L189 127Q188 165 148 167Z", "0.22"], ["M69 168L87 166Q88 194 116 192L147 191Q153 190 159 194L191 212L189 197Q188 189 197 189Q226 186 225 161L224 112Q223 91 190 93L189 75Q241 73 242 111L243 160Q245 196 208 205L212 229Q214 245 199 237L146 209L116 210Q70 212 69 168Z"], ["M13 74Q12 28 60 26L150 23Q196 22 198 67L199 126Q201 173 153 175L103 177L59 207Q43 218 44 199L46 175Q15 168 14 133ZM31 73L32 132Q33 156 56 159Q65 160 64 169L63 183L94 162Q98 159 104 159L152 157Q182 156 181 127L180 68Q179 40 150 41L60 44Q30 45 31 73Z"], ["M51 103A12 12 0 1 1 75 103A12 12 0 1 1 51 103ZM94 101A12 12 0 1 1 118 101A12 12 0 1 1 94 101ZM137 99A12 12 0 1 1 161 99A12 12 0 1 1 137 99Z"]], mini: [["M76 162Q77 204 119 204L150 203L203 230L200 198Q237 195 237 159L236 108Q235 73 183 82L184 124Q184 158 145 160Z", "0.22"], ["M65 162H87Q88 194 119 193L148 192Q155 192 160 195L191 212L189 198Q188 188 199 187Q227 184 226 159L225 109Q224 88 184 92V71Q246 68 247 108L248 159Q249 194 212 205L215 231Q217 250 199 241L147 214L118 215Q66 217 65 162Z"], ["M9 66Q8 22 53 20L148 17Q193 16 194 60L195 124Q196 169 150 171L103 173L57 203Q38 216 40 194L42 171Q11 164 10 130ZM31 65L32 129Q33 148 54 151Q65 152 64 163L63 173L94 153Q98 151 104 151L149 149Q174 148 173 125L172 61Q171 38 148 39L54 42Q30 43 31 65Z"], ["M46 98A13 13 0 1 1 72 98A13 13 0 1 1 46 98ZM89 96A13 13 0 1 1 115 96A13 13 0 1 1 89 96ZM132 94A13 13 0 1 1 158 94A13 13 0 1 1 132 94Z"]] },
  "nori-eye": { std: [["M19 131C76 29 182 30 238 126C181 224 77 222 19 131Z", "0.22"], ["M12 119C66 24 179 11 243 114Q252 127 244 139C188 236 72 241 12 144Q4 132 12 119ZM29 132C82 213 179 208 227 127C170 42 79 43 29 132Z"], ["M81 130C80 68 173 64 175 126C177 189 82 193 81 130ZM134 100Q130 91 127 100Q122 118 104 123Q94 126 104 130Q122 133 127 151Q131 161 134 151Q138 133 155 129Q165 125 155 122Q137 118 134 100Z"]], mini: [["M18 131C72 27 183 29 238 126C179 224 77 227 18 131Z", "0.22"], ["M12 116C66 17 183 10 244 112Q253 126 245 141C188 241 67 242 11 145Q2 131 12 116ZM33 131C83 209 178 206 224 127C175 49 80 48 33 131Z"], ["M83 130C80 70 170 65 173 126C176 185 86 190 83 130ZM119 112A13 13 0 1 0 145 112A13 13 0 1 0 119 112Z"]] },
  "nori-heart-chat": { std: [["M24 87Q24 39 70 37L183 32Q229 30 231 78L232 142Q233 186 187 188L122 190L66 229L69 192Q25 193 25 149Z", "0.22"], ["M15 88Q14 31 70 28L183 23Q238 21 240 78L241 142Q242 194 188 197L125 199L73 236Q55 249 57 226L59 200Q17 195 16 150ZM32 87L33 149Q34 184 69 183Q79 183 78 194L76 214L114 185Q118 182 124 182L187 180Q225 178 224 142L223 78Q222 39 184 40L71 45Q31 47 32 87Z"], ["M127 91C107 65 71 95 95 121L122 147Q129 153 135 146L162 116C184 87 146 65 127 91ZM50 116A13 13 0 1 1 76 116A13 13 0 1 1 50 116ZM180 110A13 13 0 1 1 206 110A13 13 0 1 1 180 110Z"]], mini: [["M24 85Q23 37 68 36L185 32Q231 30 232 76L233 143Q234 188 188 189L121 191L63 231L65 191Q25 190 25 148Z", "0.22"], ["M13 85Q12 27 68 25L185 21Q241 19 242 76L243 143Q244 198 188 200L124 202L71 239Q51 253 53 228L55 201Q15 194 14 148ZM34 85L35 148Q36 181 65 181Q78 181 77 194L76 210L110 185Q117 181 123 181L187 179Q223 178 222 143L221 77Q220 41 186 42L69 46Q33 47 34 85Z"], ["M127 87C101 54 54 91 86 125L120 157Q129 166 137 156L172 120C201 82 152 55 127 87Z"]] },
  "nori-ink-cross": { std: [["M48 55Q114 130 211 199C226 209 210 230 196 218Q108 149 44 72Z", "0.22"], ["M42 68C30 55 46 38 59 50Q132 123 214 194C227 205 211 223 198 212Q110 138 42 68Z"], ["M192 43C204 30 222 46 210 60Q132 145 58 213C45 225 31 208 43 196Q123 120 192 43Z"]], mini: [["M44 57Q133 147 214 197C233 208 209 237 195 222Q103 143 44 72Z", "0.22"], ["M38 67C25 53 45 33 59 47Q138 127 218 193C234 206 215 229 199 215Q103 133 38 67Z"], ["M192 39C206 24 227 43 213 59Q130 149 57 217C42 231 24 209 38 196Q120 118 192 39Z"]] },
  "nori-mail-folder": { std: [["M24 101L128 163L232 99L222 192Q220 213 199 213H56Q35 213 33 192Z", "0.22"], ["M22 100L20 60Q19 33 46 32L85 30Q101 29 112 40L125 53L195 49Q222 47 223 74L224 98H207L206 74Q206 65 196 66L126 70Q119 71 113 65L100 52Q94 46 86 47L47 49Q36 49 37 60L39 100Z"], ["M39 93Q126 95 215 89Q245 87 241 116L231 195Q228 222 201 222H55Q28 222 25 195L15 119Q11 92 39 93ZM32 118L42 193Q44 205 56 205H200Q213 205 214 193L224 114Q225 105 216 106Q126 112 39 110Q30 110 32 118Z"], ["M26 112L35 98L86 129C95 135 87 149 77 143ZM219 95L229 109L180 142C170 149 161 135 170 129Z"], ["M128 141C113 122 89 141 104 160L123 180Q128 185 133 180L153 159C168 138 142 122 128 141Z"]], mini: [["M24 104L232 101L222 197Q220 216 202 216H55Q34 216 32 197Z", "0.22"], ["M20 111V56Q20 28 49 28L88 27Q101 27 111 37L126 50L196 46Q224 45 225 73V106H205V74Q205 66 196 66L125 70Q118 71 113 66L97 51Q93 47 87 47L49 48Q40 48 40 57V111Z"], ["M39 94Q127 96 216 91Q245 90 242 119L233 196Q230 226 201 226H55Q26 226 23 197L14 122Q10 93 39 94ZM34 121L43 195Q44 206 56 206H200Q212 206 213 194L222 118Q223 110 215 111Q127 116 41 114Q33 114 34 121Z"], ["M128 141C109 117 79 143 99 164L122 188Q128 194 134 188L158 163C177 139 146 118 128 141Z"]] },
  "nori-moon-frame": { std: [["M35 164L86 112Q96 102 109 114L141 144L173 112Q184 101 195 112L226 138L228 189Q229 210 209 212L62 224Q40 226 39 205Z", "0.22"], ["M45 36Q117 28 192 23Q222 21 225 51L237 187Q240 218 209 221Q138 228 66 233Q34 235 31 204L18 70Q15 39 45 36ZM47 53Q33 55 35 69L48 202Q49 217 64 216Q136 211 207 204Q221 202 220 188L208 52Q207 39 193 40Q116 46 47 53Z"], ["M33 151L81 100Q97 84 115 100L140 125L168 101Q183 87 201 102L228 124L219 138L190 115Q184 110 178 115L152 137L161 146C169 154 158 166 150 159L104 113Q97 106 90 114L43 166Z"], ["M122 80A16 16 0 1 1 154 80A16 16 0 1 1 122 80ZM40 185Q122 180 222 170L224 186Q150 194 42 201Z"]], mini: [["M36 173L88 114L139 164L181 124L224 159L228 188Q229 210 206 212L64 224Q41 226 39 204Z", "0.22"], ["M45 34Q117 26 192 21Q224 19 227 51L239 187Q242 220 209 223Q138 230 66 235Q32 237 29 204L16 70Q13 37 45 34ZM47 54Q35 55 36 69L49 202Q50 216 64 215Q136 210 207 203Q220 201 219 188L207 53Q206 40 193 41Q116 47 47 54Z"], ["M31 164L75 114Q90 96 108 113L138 143L168 115Q183 101 199 116L228 143L216 160L188 133Q183 128 179 133L151 158L160 166C170 176 156 190 146 181L98 132Q91 125 86 132L45 180ZM118 86A18 18 0 1 1 154 86A18 18 0 1 1 118 86Z"]] },
  "nori-open-folder": { std: [["M24 207L56 128Q61 116 74 116L220 109Q243 108 234 129L204 202Q198 215 181 216L47 222Q27 223 24 207Z", "0.22"], ["M13 198L11 61Q10 31 40 30L82 28Q94 28 103 36L120 51L182 48Q214 47 215 78L216 110L199 111L198 78Q197 64 183 65L118 68Q112 69 107 64L91 49Q86 44 79 45L40 47Q28 48 28 61L30 197Q30 213 42 213L44 230Q14 230 13 198Z"], ["M39 213L182 207Q193 207 197 197L226 126Q230 117 220 118L74 125Q66 125 63 133L32 212L16 206L47 126Q54 109 73 108L220 101Q256 99 242 133L213 204Q205 223 183 224L44 230Z"], ["M78 82L154 79C165 79 165 94 155 94L61 98L70 88Q73 83 78 82Z"]], mini: [["M21 207L56 124Q62 111 76 111L220 107Q246 106 235 129L204 203Q198 217 182 217L44 221Q25 222 21 207Z", "0.22"], ["M10 198L8 58Q8 27 39 26L81 25Q96 24 105 33L123 49L184 47Q218 46 219 78L219 108L198 109L198 78Q198 68 184 68L119 70Q113 70 107 65L90 49Q87 46 81 46L40 47Q29 47 29 59L31 197Q31 211 46 210L46 232Q11 232 10 198Z"], ["M44 211L182 206Q191 206 195 197L224 124Q227 117 219 118L77 122Q68 122 65 130L31 214L12 205L46 121Q54 102 75 101L220 97Q260 96 245 133L214 207Q206 227 182 228L44 232Z"]] },
  "nori-pencil": { std: [["M47 158L172 33Q191 15 211 33L223 45Q240 61 222 80L95 204Q86 172 47 158Z", "0.22"], ["M38 156Q94 95 166 27Q191 3 216 26L231 41Q254 64 229 88Q161 156 99 212Q94 217 86 219L36 233Q16 238 21 218L32 169Q34 161 38 156ZM50 168L39 214L83 202Q88 201 92 197Q154 140 217 76Q229 64 218 53L204 39Q191 27 178 40Q103 111 50 168Z"], ["M45 151Q91 157 106 201L89 207Q78 173 42 168ZM147 56L159 44Q194 54 210 93L195 100Q180 68 147 56ZM30 189Q53 191 63 218L29 225Z"], ["M131 217C160 202 193 226 226 211C236 206 244 220 233 226C196 246 167 220 136 232C126 236 121 222 131 217Z"]], mini: [["M47 157L172 33Q191 14 211 32L224 46Q240 63 223 81L95 204Z", "0.22"], ["M35 156Q91 96 165 26Q191 1 217 25L231 39Q256 64 230 90Q164 157 99 215Q94 220 85 222L35 236Q13 241 18 219L30 168Q31 161 35 156ZM50 171L40 213L81 202Q85 201 90 196Q154 136 216 75Q226 64 216 54L203 40Q191 30 179 41Q103 113 50 171Z"], ["M40 153L55 146L108 196L94 211ZM146 59L160 44L211 94L196 109ZM133 214C166 201 191 224 224 210C237 204 245 223 232 229C196 245 166 221 139 233C126 238 120 219 133 214Z"]] },
  "nori-petal-refresh": { std: [["M107 167Q85 118 141 89L144 107L162 107Q165 157 107 167Z", "0.22"], ["M19 111C31 20 143 -9 211 65L209 34C208 22 225 21 226 33L231 89Q232 100 220 99L181 95C169 94 170 77 182 78L203 80C145 17 51 37 37 114C35 126 17 123 19 111ZM237 145C225 236 113 265 45 191L47 222C48 234 31 235 30 223L25 167Q24 156 36 157L75 161C87 162 86 179 74 178L53 176C111 239 205 219 219 142C221 130 239 133 237 145Z"], ["M99 166C85 132 103 96 135 81Q145 76 148 87L151 99L161 99Q171 99 170 110C168 144 144 170 111 174Q102 175 99 166ZM112 158Q145 151 153 115L145 115Q138 116 137 109L135 100Q104 121 112 158Z"]], mini: [["M109 162Q88 105 150 91L148 108L165 108Q154 160 109 162Z", "0.22"], ["M16 109C29 20 143 -8 211 62L209 34C208 20 228 18 229 32L234 88Q235 101 222 101L178 97C165 96 166 76 180 77L198 79C142 23 51 41 37 112C34 126 14 123 16 109ZM240 147C227 236 113 264 45 194L47 222C48 236 28 238 27 224L22 168Q21 155 34 155L78 159C91 160 90 180 76 179L58 177C114 233 205 215 219 144C222 130 242 133 240 147Z"], ["M104 163Q85 109 140 89Q149 86 147 97L145 107L156 106Q168 105 165 117Q152 158 104 163Z"]] },
  "nori-quiet": { std: [["M58 89L170 186L39 183Q61 137 58 89ZM90 53Q178 -1 202 142Z", "0.22"], ["M87 44C136 17 199 42 203 106Q204 122 210 139C214 151 196 157 192 145Q185 127 184 106C182 57 135 39 96 61C85 67 76 50 87 44ZM50 92C51 80 69 82 68 94Q68 144 51 176Q114 182 176 176L194 194Q122 202 35 192Q22 190 30 178Q53 145 50 92Z"], ["M115 24C115 11 134 10 134 23L135 48L116 49ZM89 191L107 192C111 232 155 230 155 190L173 189C173 253 93 256 89 191Z"], ["M24 38C14 27 29 13 40 23Q139 119 233 218C243 229 228 244 217 233Q123 132 24 38Z"]], mini: [["M56 97L174 187L33 183Q54 149 56 97ZM92 46Q189 -10 201 143Z", "0.25"], ["M85 36C144 9 205 38 209 103Q210 120 214 132C219 147 197 154 192 140Q185 121 185 104C183 57 139 36 95 57C81 64 71 43 85 36ZM45 97C45 82 68 82 68 97Q68 146 51 173Q112 180 171 173L192 195Q117 202 31 195Q14 193 24 177Q47 146 45 97Z"], ["M113 20C113 5 136 4 136 19L137 41L114 42ZM84 192L106 193C109 231 154 229 155 191L177 190C177 258 87 261 84 192Z"], ["M18 35C6 22 24 5 37 17L240 219C252 232 234 250 221 237Z"]] },
  "nori-shield-alert": { std: [["M126 24Q163 47 220 52C225 140 204 196 132 232C63 204 34 142 34 58Q86 51 126 24Z", "0.22"], ["M116 18Q125 11 135 17Q170 38 214 42Q229 43 230 58C235 140 211 203 141 239Q132 244 122 239C53 208 25 145 24 62Q23 51 35 49Q81 43 116 18ZM126 34Q88 58 43 66C46 139 69 192 132 223C193 191 214 137 212 60Q163 54 126 34Z"], ["M114 82C113 64 141 63 141 81L139 132C138 146 119 147 118 133ZM115 171C114 151 144 150 145 169C146 188 116 190 115 171Z"]], mini: [["M126 24Q167 47 222 53C226 145 196 201 131 232C65 204 32 148 33 57Q88 48 126 24Z", "0.22"], ["M116 16Q125 10 135 15Q175 36 219 41Q234 43 234 57C236 148 208 208 141 241Q131 246 121 241C53 211 21 147 21 61Q21 48 34 46Q79 40 116 16ZM126 37Q86 60 45 67C48 140 71 188 131 220C187 190 211 140 210 64Q165 58 126 37Z"], ["M111 81C110 60 143 59 143 80L141 126C140 144 116 144 115 127ZM114 172A16 16 0 1 1 146 172A16 16 0 1 1 114 172Z"]] },
  "nori-smile": { std: [["M49 145C44 124 92 118 94 137C97 157 53 165 49 145ZM162 137C161 116 208 115 208 135C209 154 164 157 162 137Z", "0.22"], ["M17 133C13 74 62 19 123 16C191 13 238 61 240 122C242 189 193 238 132 240C67 242 19 195 17 133ZM34 132C36 185 77 225 131 223C183 221 225 179 223 123C221 71 182 31 124 33C73 35 31 82 34 132Z"], ["M60 109C60 78 100 73 109 103C112 114 99 119 94 109Q84 89 76 111C72 121 59 119 60 109ZM146 103C150 73 190 69 196 99C198 110 185 114 180 104Q171 85 162 106C158 116 145 114 146 103Z"], ["M87 158C82 147 96 140 103 150C117 174 147 173 159 146C164 135 180 140 176 152C161 194 107 199 87 158Z"]], mini: [["M47 143C44 121 87 117 90 138C92 158 50 164 47 143ZM167 136C165 116 207 113 210 133C212 154 169 157 167 136Z", "0.22"], ["M14 132C12 67 62 16 124 14C191 12 241 60 242 124C244 188 194 240 131 242C65 244 16 196 14 132ZM36 131C38 183 77 222 130 220C182 218 222 176 220 124C218 72 178 34 125 36C75 37 34 79 36 131Z"], ["M71 103C70 77 96 77 97 102C98 128 72 128 71 103ZM157 99C156 73 182 73 183 98C184 124 158 124 157 99ZM84 158C78 144 96 135 104 148C117 171 147 170 157 145C163 131 182 138 178 152C165 195 103 200 84 158Z"]] },
  "nori-sprout-plus": { std: [["M164 93Q162 48 209 36L207 52L222 51Q210 96 164 93Z", "0.22"], ["M112 40C112 25 133 24 133 39L135 117Q175 116 218 117C232 117 232 138 218 138L135 139L135 219C135 236 112 236 112 219L113 139Q68 140 29 143C14 144 12 122 28 121Q74 118 113 118Z"], ["M155 91Q155 44 204 28Q216 24 216 36L215 44L222 43Q233 42 230 53Q218 100 166 101Q155 102 155 91ZM171 85Q198 82 211 60Q196 63 200 47Q178 58 171 85Z"]], mini: [["M157 88Q151 32 220 25Q226 90 157 88Z", "0.22"], ["M110 39C110 21 136 21 136 39V116L220 115C238 115 238 140 220 140H136V220C136 238 110 239 110 220L111 141L28 144C10 145 9 119 27 118L111 116Z"], ["M159 85Q158 43 204 28Q212 25 211 34L210 42L219 41Q227 40 224 49Q209 91 165 91Q159 91 159 85Z"]] },
  "nori-star-lens": { std: [["M28 107C29 62 62 28 108 28C154 28 187 61 187 105C187 151 152 187 107 187C63 187 27 152 28 107ZM164 177L177 163L225 210Q234 235 211 226Z", "0.22"], ["M20 107C21 57 59 20 108 20C159 20 196 58 196 105C196 124 190 142 180 156L230 202C254 225 222 256 200 232L154 182C140 191 124 196 107 196C59 196 19 157 20 107ZM37 107C36 147 68 179 107 179C147 179 179 146 179 105C179 66 149 37 108 37C67 37 38 67 37 107ZM166 174L212 221C219 228 227 219 220 212L174 166Z"], ["M97 67Q100 56 105 67C110 92 118 100 142 105Q154 108 142 112C118 117 110 125 105 150Q101 162 97 150C92 125 85 118 60 112Q49 109 60 105C85 100 92 92 97 67ZM136 61Q139 54 142 61Q144 69 153 72Q161 75 153 78Q144 80 142 90Q139 97 136 90Q134 81 125 78Q117 75 125 72Q134 70 136 61Z"]], mini: [["M26 106A81 81 0 1 1 188 106A81 81 0 1 1 26 106Z", "0.22"], ["M16 107A91 91 0 1 1 180 161L233 211C249 226 227 249 211 233L161 180A91 91 0 0 1 16 107ZM36 107A71 71 0 1 0 178 107A71 71 0 1 0 36 107Z"], ["M101 66Q107 48 113 66Q120 93 147 101Q166 107 147 113Q120 120 113 148Q107 166 101 148Q94 121 66 113Q48 107 66 101Q94 94 101 66Z"]] },
  "nori-tag": { std: [["M25 59Q23 30 52 29L123 24Q141 23 154 36L226 108Q245 127 227 146L147 230Q130 247 112 230L37 159Q26 148 26 132Z", "0.22"], ["M15 60Q13 22 51 20L123 15Q146 13 161 29L233 101Q260 128 234 153L154 236Q130 260 106 237L30 166Q17 154 17 133ZM34 59L36 132Q36 145 44 152L119 223Q130 234 140 223L220 140Q232 127 219 115L147 43Q137 33 124 34L52 39Q33 40 34 59Z"], ["M53 78C53 64 64 53 78 53C92 53 103 64 103 78C103 92 93 103 78 103C64 103 53 92 53 78ZM69 78C69 83 73 87 78 87C83 87 87 83 87 78C87 73 83 69 78 69C73 69 69 73 69 78Z"], ["M143 122C120 95 88 130 112 153Q123 164 143 179Q150 184 155 176L180 146C201 116 160 94 143 122Z"]], mini: [["M20 51Q20 26 45 25L124 21Q143 20 157 34L230 108Q247 125 230 144L144 232Q131 247 114 232L31 154Q21 144 21 131Z", "0.25"], ["M8 52Q7 15 45 13L124 9Q148 8 165 25L238 99Q264 125 239 152L153 240Q131 263 106 241L23 163Q10 150 10 131ZM32 52L34 130Q34 140 40 145L122 223Q130 231 137 223L221 136Q230 126 221 117L148 42Q138 32 125 33L46 37Q32 37 32 52Z"], ["M55 75A21 21 0 1 1 97 75A21 21 0 1 1 55 75Z"], ["M144 123C122 98 93 131 116 152Q126 162 145 175Q151 180 156 173L179 144C198 116 159 97 144 123Z"]] }
};

// webui/icons.ts
var SVG_NS = "http://www.w3.org/2000/svg";
function renderPathsSvg(doc, paths, size = 18, className = "") {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  svg.style.flexShrink = "0";
  if (className) svg.setAttribute("class", className);
  for (const entry of paths) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", entry[0]);
    if (entry.length > 1 && entry[1]) path.setAttribute("opacity", entry[1]);
    svg.appendChild(path);
  }
  return svg;
}
function pickDualPaths(entry, size, variant) {
  if (variant === "mini") return entry.mini;
  if (variant === "std") return entry.std;
  return size <= NORI_MINI_MAX_PX ? entry.mini : entry.std;
}
function svgIcon(doc, id, size = 18, className = "", variant = "auto") {
  return renderPathsSvg(doc, pickDualPaths(NORI_ICONS[id], size, variant), size, className);
}

// webui/shared.ts
function tintChannel(node, id, kind = "group") {
  let hash = 0;
  for (const ch of `${kind}:${id}`) hash = Math.imul(hash, 31) + ch.codePointAt(0) >>> 0;
  node.style.setProperty("--q-hue", String([298, 152, 49, 244, 347, 192, 93, 269, 128, 322, 29, 67][hash % 12]));
  node.classList.add("un-qqm-tinted");
}
function groupCheck(ctx, t, g, checked, saved, change, disabled = false) {
  const label = ctx.ui.h("label", "un-qqm-check");
  const box = ctx.ui.h("input");
  box.type = "checkbox";
  box.checked = checked;
  box.dataset.choice = g.id;
  box.disabled = disabled;
  box.onchange = change;
  const name = ctx.ui.h("span", null, g.name === g.id ? g.id : `${g.name} \xB7 ${g.id}`);
  tintChannel(name, g.id);
  label.append(box, name);
  if (g.listening === false) label.append(ctx.ui.h("small", null, t.notListening));
  if (saved !== checked) label.append(ctx.ui.h("small", "un-qqm-change", t.pending));
  return label;
}
function formatMs(ms) {
  return ms < 1e3 ? `${Math.round(ms)}ms` : `${(ms / 1e3).toFixed(2)}s`;
}
function formatBytes(bytes) {
  if (!bytes) return "\u2014";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function fillTemplate(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => k in vars ? String(vars[k]) : `{${k}}`);
}
var disclosureId = 0;
function disclosure(ctx, button, region, label) {
  region.id = `un-qqm-disclosure-${++disclosureId}`;
  button.setAttribute("aria-controls", region.id);
  function expand(open) {
    button.setAttribute("aria-expanded", String(open));
    label?.(open);
  }
  button.addEventListener("click", () => expand(button.getAttribute("aria-expanded") !== "true"), { signal: ctx.signal });
  expand(false);
  return expand;
}
function rememberReadingPosition(list) {
  const doc = list.ownerDocument;
  let viewport = list.parentElement;
  while (viewport && viewport !== doc.scrollingElement && !/^(auto|scroll)$/.test(getComputedStyle(viewport).overflowY)) {
    viewport = viewport.parentElement;
  }
  const scroller = viewport ?? doc.scrollingElement;
  if (!scroller) return;
  const top = scroller === doc.scrollingElement ? 0 : Math.max(0, scroller.getBoundingClientRect().top);
  const bounds = list.getBoundingClientRect();
  if (bounds.top >= top || bounds.bottom <= top) return;
  const rows = () => Array.from(list.querySelectorAll("[data-record]"));
  const first = rows().find((row) => row.getBoundingClientRect().bottom > top);
  if (!first) return;
  const y = first.getBoundingClientRect().top;
  return () => {
    const row = rows().find((n) => n.dataset.record === first.dataset.record);
    if (row) scroller.scrollTop += row.getBoundingClientRect().top - y;
  };
}
function replaceChoices(host, ...nodes) {
  const active = host.ownerDocument.activeElement;
  const key = active instanceof HTMLElement && host.contains(active) ? active.dataset.choice : void 0;
  host.replaceChildren(...nodes);
  if (key === void 0) return;
  const choices = Array.from(host.querySelectorAll("[data-choice]"));
  (choices.find((node) => node.dataset.choice === key) ?? choices[0])?.focus();
}
var modal = '[role="dialog"][aria-modal="true"]';
function focusable(node) {
  if (node.tabIndex < 0 || node.matches(":disabled") || node.closest("[inert]")) return false;
  return node.checkVisibility?.({ visibilityProperty: true }) ?? (node.getClientRects().length > 0 && !node.closest("details:not([open]) > :not(summary)"));
}
function containFocus(dialog, title, signal) {
  if (!dialog.hasAttribute("aria-labelledby")) dialog.setAttribute("aria-label", title);
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (event.isComposing || event.repeat)) event.stopPropagation();
    if (event.key !== "Tab" || event.isComposing) return;
    const controls = Array.from(dialog.querySelectorAll(
      'button,input,textarea,select,summary,a[href],[tabindex="0"]'
    )).filter(focusable);
    if (dialog.ownerDocument.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }, { signal });
}
function panelDrawer(ctx, title, body, onClose, opener = body.ownerDocument.activeElement) {
  const { root, signal } = ctx;
  const handle = ctx.ui.drawer(title, body);
  const dialog = body.closest(modal);
  if (!dialog?.parentElement || signal.aborted) return handle;
  const life = new AbortController();
  containFocus(dialog, title, life.signal);
  const trigger = opener instanceof HTMLElement ? opener : null;
  const key = trigger?.dataset.choice;
  const list = trigger?.closest("[data-choice-list]");
  const wasInert = root.inert;
  root.inert = true;
  const first = Array.from(body.querySelectorAll("input:enabled,button:enabled,select:enabled,textarea:enabled")).find(focusable);
  (first ?? body).focus({ preventScroll: true });
  const observer = new MutationObserver(() => {
    if (!dialog.isConnected) close();
  });
  observer.observe(dialog.parentElement, { childList: true });
  function close() {
    if (life.signal.aborted) return;
    observer.disconnect();
    life.abort();
    root.inert = wasInert;
    onClose?.();
    if (signal.aborted) return;
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    else if (list?.isConnected && key !== void 0) {
      const choices = Array.from(list.querySelectorAll("[data-choice]"));
      (choices.find((node) => node.dataset.choice === key) ?? choices[0])?.focus();
    }
  }
  signal.addEventListener("abort", close, { once: true, signal: life.signal });
  return { dispose() {
    handle.dispose();
    close();
  } };
}
async function confirmChange(ctx, options) {
  const doc = ctx.root.ownerDocument;
  const opener = doc.activeElement;
  const answer = ctx.ui.confirm(options);
  const dialog = doc.activeElement?.closest(modal);
  if (!dialog || dialog.contains(opener) || ctx.signal.aborted) return answer;
  const life = new AbortController();
  const background = opener?.closest(modal) ?? ctx.root;
  const wasInert = background.inert;
  background.inert = true;
  if (options.body) dialog.setAttribute("aria-description", options.body);
  containFocus(dialog, options.title, life.signal);
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.repeat && !e.isComposing) {
      e.stopPropagation();
      e.preventDefault();
      dialog.querySelector("button")?.click();
    }
  }, { signal: life.signal });
  dialog.querySelector("button")?.focus();
  try {
    return await answer;
  } finally {
    life.abort();
    background.inert = wasInert;
    if (!ctx.signal.aborted && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }
}
function revealInput(input) {
  for (let fold = input.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) {
    fold.open = true;
  }
  input.focus();
}
function integerFields(ctx, sync, badRange) {
  const fields = [];
  function numInput(initial, min, max, onValid, error) {
    const input = ctx.ui.input({
      type: "number",
      value: String(initial),
      cls: "mono un-qqm-num-input",
      onInput: () => {
        if (valid()) onValid(input.valueAsNumber);
        else sync();
      }
    });
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.required = true;
    function valid() {
      const n = input.valueAsNumber;
      input.setCustomValidity("");
      if (!input.validity.valid) return false;
      const underflow = n === 0 && /[1-9]/.test(input.value.split(/e/i)[0]);
      input.setCustomValidity(!Number.isSafeInteger(n) || underflow ? badRange : error?.(n) ?? "");
      return input.validity.valid;
    }
    fields.push({ input, valid });
    return input;
  }
  const invalid = () => {
    for (let i = fields.length - 1; i >= 0; i--) {
      if (!fields[i].input.isConnected) fields.splice(i, 1);
    }
    return fields.find((field) => !field.valid())?.input;
  };
  function validate() {
    const first = invalid();
    if (!first) return true;
    revealInput(first);
    first.reportValidity();
    return false;
  }
  return { numInput, invalid, validate };
}
function isAllowedRemoteUrl(raw) {
  const s = raw.trim();
  if (!s) return true;
  try {
    const u = new URL(s);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]");
  } catch {
    return false;
  }
}
var GROUP_FILTER_THRESHOLD = 10;
function createGroupFilter(ctx, t, onChange) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let query = "";
  let onlySelected = false;
  const bar = ui.h("div", "un-qqm-group-filter-bar");
  const search = ui.input({
    type: "search",
    placeholder: t.tuningGroupFilterPlaceholder,
    cls: "un-qqm-group-filter-input",
    onInput: () => {
      query = search.value.trim().toLowerCase();
      onChange();
    }
  });
  search.setAttribute("aria-label", t.tuningGroupFilterPlaceholder);
  const onlyBtn = doc.createElement("button");
  onlyBtn.type = "button";
  onlyBtn.className = "un-qqm-chip-btn";
  onlyBtn.setAttribute("aria-pressed", "false");
  onlyBtn.textContent = t.tuningGroupOnlySelected;
  onlyBtn.addEventListener("click", () => {
    onlySelected = !onlySelected;
    onlyBtn.classList.toggle("is-active", onlySelected);
    onlyBtn.setAttribute("aria-pressed", String(onlySelected));
    onChange();
  }, { signal });
  bar.append(search, onlyBtn);
  bar.hidden = true;
  return {
    bar,
    apply(groups, picked) {
      const large = groups.length > GROUP_FILTER_THRESHOLD;
      bar.hidden = !large;
      if (!large) {
        query = "";
        onlySelected = false;
        if (search.value) search.value = "";
        onlyBtn.classList.remove("is-active");
        onlyBtn.setAttribute("aria-pressed", "false");
        return { items: groups, large: false };
      }
      onlyBtn.textContent = picked.size > 0 ? `${t.tuningGroupOnlySelected} (${picked.size})` : t.tuningGroupOnlySelected;
      const filtered = groups.filter((g) => {
        if (onlySelected && !picked.has(g.id)) return false;
        if (query && !g.name.toLowerCase().includes(query) && !g.id.includes(query)) return false;
        return true;
      });
      return { items: filtered, large: true };
    }
  };
}
function isValidQqId(raw) {
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw));
}
function splitTokenInput(raw) {
  return [...new Set(raw.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean))];
}
function splitIdInput(raw) {
  return [...new Set(raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean))];
}
function qqmBtn(ctx, label, icon, opts = {}) {
  const doc = ctx.root.ownerDocument;
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "un-qqm-btn";
  if (opts.variant === "primary") btn.classList.add("un-qqm-btn-primary");
  if (opts.variant === "danger") btn.classList.add("un-qqm-btn-danger");
  if (opts.size === "sm") btn.classList.add("un-qqm-btn-sm");
  if (opts.iconOnly) btn.classList.add("un-qqm-btn-icon");
  if (icon) btn.append(svgIcon(doc, icon, opts.size === "sm" ? 13 : 14, "un-qqm-icon"));
  if (!opts.iconOnly) btn.append(ctx.ui.h("span", null, label));
  const a11y = opts.ariaLabel ?? (opts.iconOnly ? label : void 0);
  if (a11y) btn.setAttribute("aria-label", a11y);
  if (opts.title ?? (opts.iconOnly ? label : void 0)) btn.title = opts.title ?? label;
  if (opts.onClick) btn.addEventListener("click", opts.onClick, { signal: ctx.signal });
  return btn;
}
function createChipEditor(ctx, opts) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let values = [...new Set(opts.initial.map((v) => v.trim()).filter(Boolean))];
  let disabled = false;
  const wrap = ui.h("div", "un-qqm-chip-editor");
  const cloud = ui.h("div", "un-qqm-chip-cloud");
  const row = ui.h("div", "un-qqm-custom-input-row");
  const input = ui.input({
    placeholder: opts.placeholder,
    cls: opts.mono ? "mono" : void 0,
    onInput: opts.onPendingChange
  });
  input.setAttribute("aria-label", opts.placeholder);
  const addBtn = qqmBtn(ctx, opts.addLabel, "nori-sprout-plus", {
    size: "sm",
    onClick: () => {
      commitPending();
    }
  });
  row.append(input, addBtn);
  wrap.append(cloud, row);
  function renderChips() {
    if (!values.length) {
      cloud.replaceChildren(
        opts.emptyText ? ui.h("span", "un-qqm-chip-empty", opts.emptyText) : doc.createTextNode("")
      );
      cloud.hidden = !opts.emptyText;
      return;
    }
    cloud.hidden = false;
    cloud.replaceChildren(...values.map((val) => {
      const chip = ui.h("span", `un-qqm-draft-tag${opts.mono ? " mono" : ""}`);
      chip.append(ui.h("span", null, val));
      const rm = doc.createElement("button");
      rm.type = "button";
      rm.className = "un-qqm-draft-remove";
      rm.disabled = disabled;
      rm.setAttribute("aria-label", `${opts.removePrefix} ${val}`);
      rm.append(svgIcon(doc, "nori-ink-cross", 11, "un-qqm-icon"));
      rm.addEventListener("click", () => {
        if (disabled) return;
        values = values.filter((v) => v !== val);
        renderChips();
        opts.onChange?.([...values]);
        input.focus();
      }, { signal });
      chip.append(rm);
      return chip;
    }));
  }
  function commitPending() {
    const raw = input.value.trim();
    if (!raw) return true;
    const pieces = opts.splitBySpace ? splitIdInput(raw) : splitTokenInput(raw);
    for (const piece of pieces) {
      const err = opts.validate?.(piece);
      if (err) {
        ui.toast(err, "bad");
        input.focus();
        return false;
      }
    }
    let changed = false;
    for (const piece of pieces) {
      if (!values.includes(piece)) {
        values.push(piece);
        changed = true;
      }
    }
    input.value = "";
    if (changed) {
      renderChips();
      opts.onChange?.([...values]);
    } else opts.onPendingChange?.();
    return true;
  }
  input.addEventListener("keydown", (ev) => {
    if (ev.isComposing) return;
    if (ev.key === "Enter" || ev.key === "," || ev.key === "\uFF0C") {
      ev.preventDefault();
      commitPending();
    }
  }, { signal });
  renderChips();
  return {
    el: wrap,
    getValues: () => [...values],
    hasPending: () => !!input.value.trim(),
    setValues(next, keepPending = false) {
      values = [...new Set(next.map((v) => v.trim()).filter(Boolean))];
      if (!keepPending) input.value = "";
      renderChips();
    },
    commitPending,
    setDisabled(next) {
      disabled = next;
      input.disabled = next;
      addBtn.disabled = next;
      for (const btn of cloud.querySelectorAll("button")) btn.disabled = next;
    }
  };
}
function createFriendPicker(ctx, opts) {
  const { ui, signal } = ctx;
  const { t } = opts;
  const doc = ctx.root.ownerDocument;
  let chosen = new Set(opts.initialSelected.filter(Boolean));
  let saved = new Set((opts.savedSelected ?? opts.initialSelected).filter(Boolean));
  let friends = opts.friends;
  let onlySelected = false;
  let busy = false;
  let loading = false;
  const container = ui.h("div", "un-qqm-manage-panel");
  const toolbar = ui.rowbar();
  const search = ui.input({ type: "search", cls: "grow", placeholder: t.friendsSearch, onInput: renderRows });
  search.setAttribute("aria-label", t.friendsSearch);
  const addBtn = qqmBtn(ctx, t.friendsAddManual, "nori-sprout-plus", { size: "sm", onClick: addManual });
  const reloadBtn = qqmBtn(ctx, t.friendsRefresh, "nori-petal-refresh", {
    size: "sm",
    iconOnly: true,
    onClick: () => {
      void reload();
    }
  });
  if (!opts.onRefresh) reloadBtn.hidden = true;
  toolbar.append(search, addBtn, reloadBtn);
  const issue = ui.msgline(t.friendsUnavailable, true);
  issue.setAttribute("role", "alert");
  const listBox = ui.h("div", "un-qqm-group-check-list");
  const emptyLine = ui.msgline(t.friendsNoResults);
  const footer = ui.h("div", "un-qqm-manage-footer");
  const onlyCb = ui.checkbox(t.selectedOnly, {
    onChange: (checked) => {
      onlySelected = checked;
      renderRows();
    }
  });
  const summaryLine = ui.h("span", "un-qqm-desc un-qqm-tabular");
  summaryLine.setAttribute("role", "status");
  footer.append(onlyCb.el, summaryLine);
  if (opts.actionButton) footer.append(opts.actionButton);
  container.append(toolbar, issue, listBox, emptyLine, footer);
  const known = /* @__PURE__ */ new Map();
  function syncKnown() {
    known.clear();
    for (const f of friends ?? []) {
      const sub = f.remark && f.nickname && f.remark !== f.nickname ? `${f.nickname} \xB7 ${f.id}` : f.id;
      known.set(f.id, { name: f.name || f.id, sub });
    }
    for (const id of saved) if (!known.has(id)) known.set(id, { name: t.friendsUnlisted, sub: id });
    for (const id of chosen) if (!known.has(id)) known.set(id, { name: t.friendsUnlisted, sub: id });
    issue.hidden = friends !== null;
  }
  function updateSummary() {
    const parts = [`${t.selected} ${chosen.size}`];
    if (friends) parts.push(`${t.discovered} ${friends.length}`);
    summaryLine.textContent = parts.join(" \xB7 ");
  }
  function renderRows() {
    const q = search.value.trim().toLowerCase();
    const entries = [...known.entries()].sort((a, b) => {
      const aSel = chosen.has(a[0]) ? 0 : 1;
      const bSel = chosen.has(b[0]) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return a[0].localeCompare(b[0]);
    });
    const nodes = [];
    for (const [id, info] of entries) {
      if (onlySelected && !chosen.has(id)) continue;
      if (q && !(id.includes(q) || info.name.toLowerCase().includes(q) || info.sub.toLowerCase().includes(q))) continue;
      const row = ui.h("div", "un-qqm-group-check-row");
      const label = ui.h("label", "un-qqm-group-check-label");
      const input = doc.createElement("input");
      input.type = "checkbox";
      input.dataset.choice = id;
      input.checked = chosen.has(id);
      input.disabled = busy;
      input.addEventListener("change", () => {
        if (input.checked) chosen.add(id);
        else chosen.delete(id);
        updateSummary();
        opts.onChange?.([...chosen]);
        renderRows();
      }, { signal });
      const infoEl = ui.h("div", "un-qqm-group-check-info");
      infoEl.append(
        ui.h("span", "un-qqm-group-check-name", info.name),
        ui.h("span", "un-qqm-chan-sub mono", info.sub)
      );
      label.append(input, infoEl);
      const right = ui.h("div", "un-qqm-group-check-right");
      const isChosen = chosen.has(id);
      const isSaved = saved.has(id);
      const stateText = isChosen && isSaved ? t.friendsAllowed : isChosen !== isSaved ? t.pending : t.friendsNotAllowed;
      right.append(ui.pill(stateText, isChosen && isSaved ? "on" : "plain"));
      row.append(label, right);
      nodes.push(row);
    }
    replaceChoices(listBox, ...nodes);
    emptyLine.hidden = nodes.length > 0;
    updateSummary();
  }
  function addManual() {
    const id = search.value.trim();
    if (!isValidQqId(id)) {
      ui.toast(t.tuningBadQq, "bad");
      search.focus();
      return;
    }
    if (!known.has(id)) known.set(id, { name: t.friendsUnlisted, sub: id });
    chosen.add(id);
    search.value = "";
    renderRows();
    opts.onChange?.([...chosen]);
  }
  async function reload() {
    if (busy || loading || !opts.onRefresh) return;
    loading = reloadBtn.disabled = true;
    try {
      const next = await opts.onRefresh();
      if (signal.aborted) return;
      friends = next;
      syncKnown();
      renderRows();
    } catch {
      if (!signal.aborted) ui.toast(t.error, "bad");
    } finally {
      loading = false;
      reloadBtn.disabled = busy;
    }
  }
  search.addEventListener("keydown", (ev) => {
    if (!ev.isComposing && ev.key === "Enter" && isValidQqId(search.value.trim())) {
      ev.preventDefault();
      addManual();
    }
  }, { signal });
  syncKnown();
  renderRows();
  return {
    el: container,
    getSelected: () => [...chosen],
    setSelected(ids) {
      chosen = new Set(ids.filter(Boolean));
      syncKnown();
      renderRows();
    },
    setSaved(ids) {
      saved = new Set(ids.filter(Boolean));
      syncKnown();
      renderRows();
    },
    setFriends(list) {
      friends = list;
      syncKnown();
      renderRows();
    },
    setDisabled(next) {
      busy = next;
      search.disabled = next;
      addBtn.disabled = next;
      reloadBtn.disabled = next || loading;
      onlyCb.input.disabled = next;
      renderRows();
    }
  };
}

// webui/channels.ts
async function mountChannels(ctx) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let overview = await ctx.invoke("overview", []);
  if (signal.aborted) return;
  const { t } = overview;
  let groupsPage = overview.groupsPage;
  let channels = overview.channels;
  let connInfo = overview.connection;
  let dmState = {
    enabled: overview.dm.enabled,
    allowUsers: [...overview.dm.allowUsers],
    maxPer10Minutes: overview.dm.maxPer10Minutes ?? 12,
    friends: overview.dm.friends
  };
  const hasMonitor = overview.hasMonitor;
  let ambientSaved = new Set(overview.ambient.groups);
  const ambientPending = /* @__PURE__ */ new Map();
  let ambientWriting = /* @__PURE__ */ new Map();
  let ambientEpoch = 0;
  let ambientUnknown = false;
  let syncAmbientButtons;
  let managerDirty;
  ctx.guardLeave(() => {
    if (ambientWriting.size || ambientPending.size) return t.channelsAmbientPending;
    return managerDirty?.() || tokenInput.value.trim() !== "" || wsUrlInput.value.trim() !== connInfo.wsUrl || selfIdInput.value.trim() !== connInfo.expectedSelfId || chatModeSelect.value !== (connInfo.requested || "") ? t.channelsLeaveGuard : null;
  });
  let stats = overview.stats;
  const savedScope = ctx.memo.get("scope", "");
  let selectedScope = savedScope && channels.some((c) => c.scope === savedScope) ? savedScope : "";
  let kindFilter = "all";
  let modeFilter = "";
  let railQuery = "";
  let feedRows = [];
  let nextCursor = null;
  let currentBefore;
  let feedSerial = 0;
  let detailSerial = 0;
  let overviewSerial = 0;
  let feedLoading = false;
  let feedDirty = false;
  let feedScheduled = false;
  let activeDrawer;
  const root = ui.h("div", "un-qqm-root");
  const headCard = ui.h("section", "un-qqm-card");
  const headBar = ui.h("div", "un-qqm-headbar");
  const titleGroup = ui.h("div", "un-qqm-title-group");
  const titleIcon = ui.h("span", "un-qqm-title-icon");
  titleIcon.append(svgIcon(doc, "nori-chats", 16, "un-qqm-icon"));
  const titleEl = ui.h("h3", "un-qqm-title", t.channelsTitle);
  const statRow = ui.h("div", "un-qqm-stat-row");
  statRow.setAttribute("role", "status");
  titleGroup.append(titleIcon, titleEl, statRow);
  const headActions = ui.h("div", "un-qqm-actions");
  const manageBtn = qqmBtn(ctx, t.channelsManage, "nori-bloom-gear", {
    variant: "primary",
    size: "sm",
    onClick: () => {
      openManageDrawer();
    }
  });
  const refreshBtn = qqmBtn(ctx, t.refreshLog, "nori-petal-refresh", {
    size: "sm",
    iconOnly: true,
    onClick: () => {
      void refreshAll();
    }
  });
  headActions.append(manageBtn, refreshBtn);
  headBar.append(titleGroup, headActions);
  headCard.append(headBar);
  root.append(headCard);
  const connSheet = ui.foldSheet("onebot-conn", {
    title: t.connPanelTitle,
    defaultOpen: !connInfo.online
  });
  const connHeading = connSheet.el.querySelector("summary > h3");
  if (connHeading) connHeading.prepend(svgIcon(doc, "nori-bell", 15, "un-qqm-icon"));
  const connStatHost = ui.h("div");
  const connFormGrid = ui.h("div", "un-qqm-form-grid-2");
  const wsUrlInput = ui.input({
    value: connInfo.wsUrl,
    cls: "mono",
    placeholder: "ws://127.0.0.1:3001/onebot/v11/ws"
  });
  const selfIdInput = ui.input({
    value: connInfo.expectedSelfId,
    cls: "mono",
    placeholder: t.accountHint
  });
  const tokenInput = ui.input({
    type: "password",
    value: "",
    cls: "mono",
    placeholder: connInfo.hasToken ? t.connTokenSavedPlaceholder : t.connTokenEmptyPlaceholder
  });
  tokenInput.autocomplete = "new-password";
  const chatModeSelect = ui.select({});
  const modeOpts = [
    { value: "auto", label: t.connChatModeAuto },
    { value: "standard", label: t.connChatModeStandard },
    { value: "isolated", label: t.connChatModeIsolated }
  ];
  if (connInfo.requested === "") {
    modeOpts.push({ value: "", label: t.safeNegotiation });
  } else if (connInfo.requested === "legacy") {
    modeOpts.push({ value: "legacy", label: "legacy" });
  }
  for (const opt of modeOpts) {
    const el = doc.createElement("option");
    el.value = opt.value;
    el.textContent = opt.label;
    chatModeSelect.append(el);
  }
  chatModeSelect.value = connInfo.requested ?? "auto";
  const wsField = ui.h("label", "un-qqm-field-box");
  wsField.append(ui.h("span", "un-qqm-field-label", t.connection), wsUrlInput);
  const tokenField = ui.h("label", "un-qqm-field-box");
  tokenField.append(ui.h("span", "un-qqm-field-label", t.connTokenLabel), tokenInput);
  const selfField = ui.h("label", "un-qqm-field-box");
  selfField.append(ui.h("span", "un-qqm-field-label", t.account), selfIdInput);
  const chatModeField = ui.h("label", "un-qqm-field-box");
  chatModeField.append(ui.h("span", "un-qqm-field-label", t.connChatModeLabel), chatModeSelect);
  connFormGrid.append(wsField, tokenField, selfField, chatModeField);
  const connActionBar = ui.h("div", "un-qqm-conn-actions");
  const connMsg = ui.msgline();
  const connBtns = ui.h("div", "un-qqm-actions");
  const clearTokenBtn = qqmBtn(ctx, t.connTokenClear, "nori-ink-cross", {
    size: "sm",
    onClick: () => {
      void runClearToken();
    }
  });
  const testConnBtn = qqmBtn(ctx, t.connTest, "nori-star-lens", {
    size: "sm",
    onClick: () => {
      void runTestConnection();
    }
  });
  const saveConnBtn = qqmBtn(ctx, connInfo.enabled ? t.connSaveReconnect : t.connSaveEnable, "nori-bloom-check", {
    variant: "primary",
    size: "sm",
    onClick: () => {
      void saveAndReconnect();
    }
  });
  const reconnectBtn = qqmBtn(ctx, t.connReconnect, "nori-petal-refresh", {
    size: "sm",
    onClick: () => {
      void runReconnectOnly();
    }
  });
  connBtns.append(clearTokenBtn, testConnBtn, reconnectBtn, saveConnBtn);
  connActionBar.append(connMsg, connBtns);
  const connDisabledNote = ui.h("p", "un-qqm-desc", t.connDisabledHint);
  connSheet.body.append(connStatHost, connFormGrid, connActionBar, connDisabledNote);
  root.append(connSheet.el);
  function connStatusText(c) {
    if (c.authMismatch) return t.connAuthMismatch;
    if (c.reconnecting || c.disconnected && c.enabled) {
      return fillTemplate(t.connReconnecting, { n: Math.max(1, c.reconnectAttempt) });
    }
    if (c.online) return t.connOnline;
    if (c.state === "loading") return t.connLoading;
    return t.connOffline;
  }
  function connModeText(c) {
    if (c.mode === "single-core") return fillTemplate(t.connModeSingle, { slots: c.maxSlots || 1 });
    if (c.mode === "standard") return t.connModeStandard;
    return t.connModeOffline;
  }
  function renderConnPanel(syncInputs = false) {
    const statusLabel = connStatusText(connInfo);
    const modeLabel = connModeText(connInfo);
    const accLabel = connInfo.account || connInfo.expectedSelfId || t.connNotLoggedIn;
    connSheet.note.textContent = connInfo.online ? `${statusLabel} \xB7 QQ ${accLabel} \xB7 ${modeLabel}` : `${statusLabel}${connInfo.wsUrl ? ` \xB7 ${connInfo.wsUrl}` : ""}`;
    connSheet.note.classList.toggle("bad", !connInfo.online && connInfo.enabled);
    connStatHost.replaceChildren(ui.statgrid([
      { k: t.connStateLabel, v: statusLabel, accent: connInfo.online },
      { k: t.connAccountLabel, v: accLabel },
      { k: t.connModeLabel, v: modeLabel },
      { k: t.chatMode, v: connInfo.requested || t.safeNegotiation },
      { k: t.negotiated, v: connInfo.delivery || "\u2014" },
      { k: t.connTokenLabel, v: connInfo.hasToken ? t.connTokenSet : t.connTokenUnset }
    ]));
    connStatHost.append(ui.h("p", "un-qqm-desc", [connInfo.enhancements?.join(" \xB7 "), t.botAccess].filter(Boolean).join(" \u2014 ")));
    if (syncInputs) {
      wsUrlInput.value = connInfo.wsUrl;
      selfIdInput.value = connInfo.expectedSelfId;
      const req = connInfo.requested ?? "auto";
      if (![...chatModeSelect.options].some((o) => o.value === req)) {
        const extra = doc.createElement("option");
        extra.value = req;
        extra.textContent = req || t.safeNegotiation;
        chatModeSelect.append(extra);
      }
      chatModeSelect.value = req;
    }
    tokenInput.placeholder = connInfo.hasToken ? t.connTokenSavedPlaceholder : t.connTokenEmptyPlaceholder;
    clearTokenBtn.hidden = !connInfo.hasToken;
    const saveLabel = saveConnBtn.querySelector("span");
    if (saveLabel) saveLabel.textContent = connInfo.enabled ? t.connSaveReconnect : t.connSaveEnable;
    if (!connInfo.online && connInfo.lastError) {
      connMsg.classList.add("bad");
      connMsg.textContent = connInfo.lastError;
    } else if (connInfo.online && connMsg.classList.contains("bad")) {
      connMsg.classList.remove("bad");
      connMsg.textContent = "";
    }
    reconnectBtn.disabled = !connInfo.enabled;
    connDisabledNote.hidden = connInfo.enabled;
    if (!connInfo.online && connInfo.enabled && !connSheet.el.hasAttribute("open")) {
      connSheet.el.open = true;
    }
  }
  async function runClearToken() {
    if (!connInfo.hasToken) return;
    const lock = ui.disable(clearTokenBtn, testConnBtn, saveConnBtn, reconnectBtn, tokenInput);
    try {
      await ctx.invoke("saveConnection", [{ clearToken: true }]);
      if (signal.aborted) return;
      tokenInput.value = "";
      connInfo.hasToken = false;
      ui.toast(t.connTokenCleared);
      await ctx.refresh();
      if (overview.hasMonitor) await refreshAll();
      else {
        const next = await ctx.invoke("overview", []);
        if (!signal.aborted) {
          overview = next;
          connInfo = next.connection;
          renderConnPanel(true);
          renderHeaderStats();
        }
      }
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, "bad");
    } finally {
      lock.dispose();
    }
  }
  async function runTestConnection() {
    const ws = wsUrlInput.value.trim();
    const selfId = selfIdInput.value.trim();
    const draftToken = tokenInput.value.trim();
    const lock = ui.disable(clearTokenBtn, testConnBtn, saveConnBtn, reconnectBtn, wsUrlInput, selfIdInput, tokenInput);
    connMsg.classList.remove("bad");
    connMsg.textContent = t.connTesting;
    try {
      const res = await ctx.invoke("testConnection", [ws, selfId, draftToken]);
      if (signal.aborted) return;
      if (res.normalizedWsUrl) wsUrlInput.value = res.normalizedWsUrl;
      if (res.ok) {
        if (!selfIdInput.value.trim() && res.account) selfIdInput.value = res.account;
        const msg = fillTemplate(t.connTestOk, {
          account: res.account ?? "\u2014",
          groups: res.groupCount ?? "?",
          friends: res.friendCount ?? "?",
          ms: res.latencyMs ?? 0
        });
        connMsg.classList.remove("bad");
        connMsg.textContent = msg;
        ui.toast(msg);
      } else {
        const msg = fillTemplate(t.connTestFail, { error: res.error ?? t.error });
        connMsg.classList.add("bad");
        connMsg.textContent = msg;
        ui.toast(msg, "bad");
      }
    } catch (e) {
      if (!signal.aborted) {
        const msg = fillTemplate(t.connTestFail, { error: e instanceof Error ? e.message : t.error });
        connMsg.classList.add("bad");
        connMsg.textContent = msg;
        ui.toast(msg, "bad");
      }
    } finally {
      lock.dispose();
    }
  }
  async function saveAndReconnect() {
    let written = false;
    const ws = wsUrlInput.value.trim();
    const selfId = selfIdInput.value.trim();
    const draftToken = tokenInput.value.trim();
    if (selfId && !isValidQqId(selfId)) {
      ui.toast(t.tuningBadQq, "bad");
      selfIdInput.focus();
      return;
    }
    const lock = ui.disable(clearTokenBtn, testConnBtn, saveConnBtn, reconnectBtn, wsUrlInput, selfIdInput, tokenInput, chatModeSelect);
    try {
      const nextMode = chatModeSelect.value;
      const res = await ctx.invoke("saveConnection", [{
        wsUrl: ws,
        expectedSelfId: selfId,
        chatMode: nextMode,
        ...draftToken ? { token: draftToken } : {},
        enable: true
      }]);
      if (signal.aborted) return;
      written = true;
      wsUrlInput.value = res.normalizedWsUrl;
      tokenInput.value = "";
      connInfo.wsUrl = res.normalizedWsUrl;
      connInfo.expectedSelfId = selfId;
      connInfo.requested = nextMode;
      connInfo.enabled = true;
      if (draftToken) connInfo.hasToken = true;
      await ctx.refresh();
      if (signal.aborted) return;
      if (res.online) {
        connMsg.classList.remove("bad");
        connMsg.textContent = "";
        ui.toast(t.connReconnected);
      } else {
        connMsg.classList.add("bad");
        connMsg.textContent = res.lastError || t.connStandbyHint;
        ui.toast(res.lastError || t.connStandbyHint, "bad");
      }
      const next = await ctx.invoke("overview", []);
      if (signal.aborted) return;
      if (next.hasMonitor !== hasMonitor) {
        ctx.root.replaceChildren();
        await mountChannels(ctx);
        return;
      }
      overview = next;
      connInfo = next.connection;
      groupsPage = next.groupsPage;
      channels = next.channels;
      stats = next.stats;
      dmState = {
        enabled: next.dm.enabled,
        allowUsers: [...next.dm.allowUsers],
        maxPer10Minutes: next.dm.maxPer10Minutes ?? 12,
        friends: next.dm.friends
      };
      renderConnPanel(true);
      renderHeaderStats();
      if (overview.hasMonitor) await refreshAll();
      else {
        ctx.root.replaceChildren();
        await mountChannels(ctx);
      }
    } catch (e) {
      if (!signal.aborted) {
        connMsg.classList.add("bad");
        connMsg.textContent = [written ? t.savedReconnectFailed : "", e instanceof Error ? e.message : t.saveError].filter(Boolean).join(" ");
        ui.toast(connMsg.textContent, "bad");
      }
    } finally {
      lock.dispose();
    }
  }
  async function runReconnectOnly() {
    if (!connInfo.enabled) return;
    const lock = ui.disable(testConnBtn, saveConnBtn, reconnectBtn);
    try {
      await ctx.invoke("reconnect", []);
      if (signal.aborted) return;
      await ctx.refresh();
      ui.toast(t.connReconnected);
      if (overview.hasMonitor) await refreshAll();
      else {
        const next = await ctx.invoke("overview", []);
        if (!signal.aborted) {
          overview = next;
          connInfo = next.connection;
          renderConnPanel(true);
          renderHeaderStats();
        }
      }
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, "bad");
    } finally {
      lock.dispose();
    }
  }
  renderConnPanel(true);
  function renderHeaderStats() {
    const groupCount = overview.hasMonitor ? channels.filter((c) => c.kind === "group" && c.listening).length : groupsPage.listening.length;
    const dmCount = dmState.enabled ? dmState.allowUsers.length : 0;
    const pills = [
      ui.h("span", "un-qqm-stat-pill un-qqm-tabular", fillTemplate(t.channelsListenStat, { count: groupCount }))
    ];
    if (dmState.enabled || dmCount > 0) {
      pills.push(ui.h("span", "un-qqm-stat-pill un-qqm-tabular", fillTemplate(t.channelsDmStat, { count: dmCount })));
    }
    if (overview.hasMonitor) {
      const qPill = ui.h("span", "un-qqm-stat-pill un-qqm-tabular", fillTemplate(t.channelsQueueStat, {
        running: stats.running,
        waiting: stats.waiting
      }));
      if (stats.running > 0) qPill.classList.add("is-accent");
      pills.push(qPill);
    }
    statRow.replaceChildren(...pills);
  }
  if (!overview.hasMonitor) {
    manageBtn.hidden = true;
    const bodyCard = ui.h("section", "un-qqm-card");
    bodyCard.append(ui.h("p", "un-qqm-desc", connInfo.mode === "standard" ? t.channelsStandardHint : t.connModeOffline));
    mountManager(bodyCard, false);
    root.append(bodyCard);
    ctx.root.append(root);
    renderHeaderStats();
    return;
  }
  const workspace = ui.h("section", "un-qqm-card un-qqm-split-card");
  const split = ui.h("div", "un-qqm-split");
  const rail = ui.h("aside", "un-qqm-chan-rail");
  const picker = ui.h("button", "un-qqm-picker");
  picker.type = "button";
  const currentChannel = ui.h("strong");
  const pickerLabel = ui.h("span");
  picker.append(currentChannel, pickerLabel);
  const expandRail = disclosure(ctx, picker, rail, (open) => {
    pickerLabel.textContent = open ? t.channelsCollapse : t.channelsSwitch;
  });
  const kindSeg = ui.h("div", "un-qqm-seg");
  const kindDefs = [
    { id: "all", label: t.channelsKindAll },
    { id: "group", label: t.channelsKindGroup },
    { id: "dm", label: t.channelsKindDm }
  ];
  const kindBtns = /* @__PURE__ */ new Map();
  for (const def of kindDefs) {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "un-qqm-seg-btn";
    b.textContent = def.label;
    b.addEventListener("click", () => {
      if (kindFilter === def.id) return;
      kindFilter = def.id;
      renderRail();
    }, { signal });
    kindBtns.set(def.id, b);
    kindSeg.append(b);
  }
  const railSearchWrap = ui.h("div", "un-qqm-search-box");
  railSearchWrap.append(svgIcon(doc, "nori-star-lens", 14, "un-qqm-icon un-qqm-search-ico"));
  const railSearch = ui.input({
    type: "search",
    placeholder: t.channelsSearch,
    onInput: () => {
      railQuery = railSearch.value.trim().toLowerCase();
      renderRail();
    }
  });
  railSearch.setAttribute("aria-label", t.channelsSearch);
  railSearchWrap.append(railSearch);
  const railList = ui.h("div", "un-qqm-chan-list");
  railList.setAttribute("role", "group");
  railList.setAttribute("aria-label", t.filter);
  rail.append(kindSeg, railSearchWrap, railList);
  const feedPane = ui.h("div", "un-qqm-feed-pane");
  const feedHead = ui.h("div", "un-qqm-feed-head");
  const feedTitle = ui.h("h4", "un-qqm-feed-title", t.all);
  const feedTools = ui.h("div", "un-qqm-actions");
  const latestBtn = qqmBtn(ctx, t.latest, void 0, {
    size: "sm",
    onClick: () => {
      void loadFeed(void 0, false);
    }
  });
  latestBtn.hidden = true;
  const earlierBtn = qqmBtn(ctx, t.earlier, void 0, {
    size: "sm",
    onClick: () => {
      if (nextCursor) void loadFeed(nextCursor, false);
    }
  });
  earlierBtn.disabled = true;
  feedTools.append(latestBtn, earlierBtn);
  feedHead.append(feedTitle, feedTools);
  const modeBar = ui.h("div", "un-qqm-mode-bar");
  const modeDefs = [
    { id: "", label: t.channelsModeAll },
    { id: "group", label: t.channelsModeGroup },
    { id: "ambient", label: t.channelsModeAmbient },
    { id: "dm", label: t.channelsModeDm }
  ];
  const modeBtns = /* @__PURE__ */ new Map();
  for (const def of modeDefs) {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "un-qqm-chip-btn";
    b.textContent = def.label;
    b.addEventListener("click", () => {
      if (modeFilter === def.id) return;
      modeFilter = def.id;
      currentBefore = void 0;
      renderModeBar();
      void loadFeed(void 0, false);
    }, { signal });
    modeBtns.set(def.id, b);
    modeBar.append(b);
  }
  const feedList = ui.h("div", "un-qqm-feed-list");
  feedList.dataset.choiceList = "";
  const feedMsg = ui.msgline();
  feedMsg.hidden = true;
  const retryFeed = ui.button(t.refreshLog, { size: "sm", onClick: () => void loadFeed(currentBefore) });
  feedPane.append(feedHead, modeBar, feedMsg, feedList);
  split.append(picker, rail, feedPane);
  workspace.append(split);
  root.append(workspace);
  ctx.root.append(root);
  function channelByScope(scope) {
    return channels.find((c) => c.scope === scope);
  }
  function channelLabelForRow(row) {
    const ch = channelByScope(row.scope);
    if (!ch) return row.scope.slice(0, 8);
    return ch.name !== ch.id ? `${ch.name} \xB7 ${ch.id}` : ch.group;
  }
  function outcome(row) {
    const marks = { confirmed: "\u2713", silent: "\u2013", partial: "\u25D0", running: "\u2026", cancelled: "\u2298", interrupted: "\u2161", uncertain: "?", rejected: "\u2297", failed: "!" };
    const text = row.state === "cancelled" && row.timedOut ? t.timedOut : t[row.state];
    const tag = ui.h("span", "un-qqm-outcome-tag", `${marks[row.state]} ${text}`);
    tag.dataset.result = row.state;
    return tag;
  }
  function pickChannel(scope) {
    if (picker.getClientRects().length) {
      expandRail(false);
      picker.focus({ preventScroll: true });
    }
    selectChannel(scope);
  }
  function selectChannel(scope) {
    if (selectedScope === scope) return;
    selectedScope = scope;
    ctx.memo.set("scope", scope);
    currentBefore = void 0;
    nextCursor = null;
    renderRail();
    void loadFeed(void 0, false);
  }
  function resetMissingChannel() {
    if (!selectedScope || channelByScope(selectedScope)) return false;
    selectChannel("");
    return true;
  }
  function renderModeBar() {
    for (const [id, btn] of modeBtns) {
      btn.classList.toggle("is-active", modeFilter === id);
      btn.setAttribute("aria-pressed", String(modeFilter === id));
    }
  }
  function renderRail() {
    for (const [id, btn] of kindBtns) {
      btn.classList.toggle("is-active", kindFilter === id);
      btn.setAttribute("aria-pressed", String(kindFilter === id));
    }
    const items = [];
    const allBtn = doc.createElement("button");
    allBtn.type = "button";
    allBtn.className = "un-qqm-chan-item";
    allBtn.dataset.choice = "";
    allBtn.setAttribute("aria-pressed", String(selectedScope === ""));
    if (selectedScope === "") allBtn.classList.add("is-active");
    const allMain = ui.h("span", "un-qqm-chan-main");
    allMain.append(
      svgIcon(doc, "nori-chats", 14, "un-qqm-icon"),
      ui.h("span", "un-qqm-chan-name", t.all)
    );
    const allCount = ui.h("span", "un-qqm-chan-count un-qqm-tabular", String(channels.length));
    allBtn.append(allMain, allCount);
    allBtn.addEventListener("click", () => pickChannel(""), { signal });
    items.push(allBtn);
    const filtered = channels.filter((c) => {
      if (kindFilter !== "all" && c.kind !== kindFilter) return false;
      if (!railQuery) return true;
      return c.name.toLowerCase().includes(railQuery) || c.id.includes(railQuery);
    });
    if (!channels.length) {
      items.push(ui.h("div", "un-qqm-rail-empty", t.channelsNoChannels));
    } else if (!filtered.length) {
      items.push(ui.h("div", "un-qqm-rail-empty", t.noResults));
    } else {
      for (const ch of filtered) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "un-qqm-chan-item";
        tintChannel(btn, ch.id, ch.kind);
        btn.dataset.choice = ch.scope;
        btn.setAttribute("aria-pressed", String(selectedScope === ch.scope));
        if (selectedScope === ch.scope) btn.classList.add("is-active");
        const left = ui.h("div", "un-qqm-chan-meta");
        const top = ui.h("div", "un-qqm-chan-main");
        const dot = ui.h("span", `un-qqm-dot ${ch.listening ? "is-on" : "is-off"}`);
        dot.title = ch.listening ? t.listening : t.notListening;
        const nameEl = ui.h("span", "un-qqm-chan-name", ch.name);
        top.append(
          dot,
          svgIcon(doc, ch.kind === "dm" ? "nori-heart-chat" : "nori-chats", 13, "un-qqm-icon"),
          nameEl
        );
        left.append(top);
        left.append(ui.h("span", "un-qqm-chan-sub", `${ch.id} \xB7 ${ch.listening ? t.listening : t.notListening}`));
        if (ch.kind === "group") {
          const wake = ch.lastWake;
          const line = ui.h("span", "un-qqm-wake", wake ? `${t.wakeSession} ${wake.ts.slice(5, 19).replace("T", " ")}` : t.wakeNone);
          if (wake) line.append(outcome(wake));
          left.append(line);
        }
        const right = ui.h("div", "un-qqm-chan-badges");
        if (ch.ambientOn) {
          right.append(ui.h("span", "un-qqm-micro-tag is-ambient", t.channelsAmbientBadge));
        }
        btn.append(left, right);
        btn.addEventListener("click", () => pickChannel(ch.scope), { signal });
        items.push(btn);
      }
    }
    replaceChoices(railList, ...items);
    const activeCh = selectedScope ? channelByScope(selectedScope) : void 0;
    feedTitle.textContent = activeCh ? `${activeCh.name} \xB7 ${activeCh.id}` : t.all;
    currentChannel.textContent = feedTitle.textContent;
  }
  function failureNote(row) {
    if (row.state !== "failed") return "";
    if (row.timedOut) return t.timedOut;
    switch (row.reason) {
      case "busy":
        return t.channelsFailedBusy;
      case "untrusted":
        return t.channelsFailedUntrusted;
      case "incomplete":
        return t.channelsFailedIncomplete;
      case "unavailable":
        return t.channelsFailedUnavailable;
    }
    const receipt = row.receipts?.at(-1)?.trim();
    return receipt ? `${t.receipt} \xB7 ${receipt.length > 120 ? receipt.slice(0, 120) + "\u2026" : receipt}` : "";
  }
  function renderFeed() {
    latestBtn.hidden = currentBefore === void 0;
    earlierBtn.disabled = !nextCursor || feedLoading;
    if (!feedRows.length) {
      feedList.replaceChildren(ui.h("div", "un-qqm-empty-box", t.empty));
      return;
    }
    const nodes = feedRows.map((row) => {
      const card = ui.h("div", "un-qqm-feed-row");
      card.dataset.record = String(row.cursor ?? row.result);
      const channel = channelByScope(row.scope);
      if (channel) tintChannel(card, channel.id, channel.kind);
      const top = ui.h("div", "un-qqm-feed-top");
      const left = ui.h("div", "un-qqm-feed-ident");
      const time = ui.h("span", "un-qqm-feed-time mono un-qqm-tabular", row.ts.slice(5, 19).replace("T", " "));
      const modeText = row.followup ? t.wakeFollowup : row.mode === "ambient" ? t.modeAmbient : row.mode === "dm" ? t.modeDm : t.wakeGroup;
      const modeBadge = ui.h(
        "span",
        `un-qqm-micro-tag ${row.followup ? "is-followup" : row.mode === "ambient" ? "is-ambient" : row.mode === "dm" ? "is-dm" : "is-group"}`,
        modeText
      );
      if (!selectedScope) left.append(ui.h("span", "un-qqm-feed-chan", channelLabelForRow(row)));
      left.append(time, modeBadge, outcome(row));
      top.append(left);
      if (row.result) {
        const viewBtn = qqmBtn(ctx, t.detail, "nori-eye", {
          size: "sm",
          ariaLabel: `${t.detail} \xB7 ${channelLabelForRow(row)} \xB7 ${time.textContent}`,
          onClick: () => {
            void openDetail(row, viewBtn);
          }
        });
        viewBtn.dataset.choice = String(row.result);
        top.append(viewBtn);
      }
      const meta = ui.h("div", "un-qqm-feed-meta un-qqm-tabular");
      if (row.state === "interrupted") {
        meta.textContent = `${t.attachments} ${row.attachments}`;
      } else {
        const elapsed = typeof row.elapsedMs === "number" ? formatMs(row.elapsedMs) : "";
        meta.textContent = elapsed ? fillTemplate(t.channelsMetrics, {
          elapsed,
          attachments: row.attachments,
          input: row.input,
          output: row.output
        }) : fillTemplate(t.channelsMetricsNoTime, {
          attachments: row.attachments,
          input: row.input,
          output: row.output
        });
      }
      card.append(top);
      const note = failureNote(row);
      if (note) card.append(ui.h("p", "un-qqm-failure", note));
      card.append(meta);
      return card;
    });
    replaceChoices(feedList, ...nodes);
  }
  async function openDetail(row, btn) {
    const version = ++detailSerial;
    btn.disabled = true;
    try {
      const record = await ctx.invoke("detail", [row.scope, row.result]);
      if (signal.aborted || version !== detailSerial) return;
      const timing = [
        record.waitMs ? `${t.detailWait} ${formatMs(record.waitMs)}` : "",
        typeof record.elapsedMs === "number" ? `${t.detailProcessing} ${formatMs(record.elapsedMs)}` : "",
        typeof record.queuedMs === "number" ? `${t.queued} ${formatMs(record.queuedMs)}` : "",
        typeof record.providerMs === "number" ? `${t.provider} ${formatMs(record.providerMs)}` : ""
      ].filter(Boolean);
      activeDrawer?.dispose();
      const titleState = record.state === "cancelled" && record.timedOut ? t.timedOut : t[record.state];
      const detail = ui.h("section", "un-qqm-detail");
      const block = (label, body) => {
        const section = ui.h("div");
        section.append(ui.h("strong", null, label), ui.h("p", null, body));
        detail.append(section);
      };
      const fold = (title, body) => {
        const box = ui.h("details");
        box.append(ui.h("summary", null, title), ui.h("p", null, body));
        detail.append(box);
      };
      const line = (m) => {
        const who = m.repeat ? fillTemplate(t.detailRepeat, { count: m.repeat }) : m.sender;
        return `${[m.ref, who, m.replyTo ? `\u21AA ${m.replyTo}` : ""].filter(Boolean).join("  ")}
${m.body || t.detailNoText}`;
      };
      const mode = record.followup ? t.wakeFollowup : record.mode === "ambient" ? t.modeAmbient : record.mode === "dm" ? t.modeDm : t.wakeGroup;
      detail.append(ui.h("small", null, `${mode} \xB7 ${record.ts.replace("T", " ")}`));
      if (record.trigger) block(t.detailTrigger, line(record.trigger));
      else if (record.isolated || record.text === "chat-turn/1") detail.append(ui.h("p", null, t.detailUnavailable));
      else if (record.text) detail.append(ui.h("p", null, record.text));
      if (record.sent) block(t.sent, record.sent);
      else if (record.archiveReply) block(t.detailArchived, record.archiveReply);
      else if (record.state === "confirmed" || record.state === "partial") {
        detail.append(ui.h("p", null, record.mode === "dm" && record.isolated ? t.detailPrivate : t.detailMissing));
      }
      const note = record.state === "partial" && record.isolated ? t.detailPartial : failureNote(record);
      if (note) detail.append(ui.h("p", "un-qqm-failure", note));
      if (record.sameSecond) fold(t.detailNearby, record.sameSecond);
      if (record.context?.length) fold(fillTemplate(t.detailContext, { count: record.context.length }), record.context.map(line).join("\n\n"));
      if (record.receipts.length) block(t.receipt, record.receipts.join("\n"));
      if (timing.length) detail.append(ui.h("small", null, timing.join(" \xB7 ")));
      fold(t.detailDiagnostics, [record.run, record.session].filter(Boolean).join(" \xB7 "));
      const channel = channels.find((c) => c.scope === row.scope);
      if (channel) tintChannel(detail, channel.id, channel.kind);
      detail.tabIndex = 0;
      detail.setAttribute("role", "region");
      detail.setAttribute("aria-label", t.detail);
      activeDrawer = panelDrawer(ctx, `${channelLabelForRow(row)} \xB7 ${titleState}`, detail, void 0, btn);
    } catch {
      if (!signal.aborted && version === detailSerial) ui.toast(t.error, "bad");
    } finally {
      if (!signal.aborted) btn.disabled = false;
    }
  }
  async function loadFeed(before, live = false) {
    const version = ++feedSerial;
    if (!live) {
      detailSerial++;
      feedRows = [];
      feedList.replaceChildren();
      nextCursor = null;
      currentBefore = before;
      earlierBtn.disabled = latestBtn.disabled = true;
    }
    feedLoading = true;
    feedDirty = false;
    feedMsg.hidden = true;
    feedList.setAttribute("aria-busy", "true");
    try {
      const args = [selectedScope, before ?? null, modeFilter];
      const data = await ctx.invoke("feed", args);
      if (signal.aborted || version !== feedSerial) return;
      const restore = live ? rememberReadingPosition(feedList) : void 0;
      stats = data.stats;
      channels = data.channels;
      if (resetMissingChannel()) return;
      if (data.rows.some((row) => selectedScope && row.scope !== selectedScope || modeFilter && (row.mode ?? "group") !== modeFilter)) throw Error(t.error);
      currentBefore = before;
      nextCursor = data.next;
      feedRows = data.rows;
      renderHeaderStats();
      renderRail();
      renderFeed();
      restore?.();
    } catch {
      if (!signal.aborted && version === feedSerial) {
        feedMsg.replaceChildren(t.error, retryFeed);
        feedMsg.classList.add("bad");
        feedMsg.hidden = false;
      }
    } finally {
      if (!signal.aborted && version === feedSerial) {
        feedLoading = false;
        feedList.removeAttribute("aria-busy");
        latestBtn.disabled = false;
        earlierBtn.disabled = !nextCursor;
        if (feedDirty) scheduleFeed();
      }
    }
  }
  function scheduleFeed() {
    feedDirty = true;
    if (feedLoading || feedScheduled || signal.aborted) return;
    feedScheduled = true;
    ctx.timeout(() => {
      feedScheduled = false;
      if (feedDirty && !feedLoading && !signal.aborted) void loadFeed(currentBefore, true);
    }, 120);
  }
  async function refreshAll() {
    const version = ++overviewSerial;
    const epoch = ambientEpoch;
    const syncInputs = wsUrlInput.value === connInfo.wsUrl && selfIdInput.value === connInfo.expectedSelfId;
    const lock = ui.disable(refreshBtn, manageBtn);
    try {
      const next = await ctx.invoke("overview", []);
      if (signal.aborted || version !== overviewSerial) return;
      overview = next;
      const inputsClean = syncInputs && wsUrlInput.value === connInfo.wsUrl && selfIdInput.value === connInfo.expectedSelfId;
      connInfo = next.connection;
      groupsPage = next.groupsPage;
      channels = next.channels;
      dmState = {
        enabled: next.dm.enabled,
        allowUsers: [...next.dm.allowUsers],
        maxPer10Minutes: next.dm.maxPer10Minutes ?? 12,
        friends: next.dm.friends
      };
      acceptAmbient(next.ambient.groups, epoch);
      stats = next.stats;
      renderConnPanel(inputsClean);
      renderHeaderStats();
      if (!hasMonitor || resetMissingChannel()) return;
      renderRail();
      await loadFeed(currentBefore, false);
    } catch {
      if (!signal.aborted && version === overviewSerial) ui.toast(t.error, "bad");
    } finally {
      lock.dispose();
    }
  }
  function acceptAmbient(ids, epoch) {
    if (epoch !== ambientEpoch || ambientWriting.size) return;
    ambientSaved = new Set(ids);
    ambientUnknown = false;
    syncAmbientButtons?.();
  }
  function ambientSelected(id) {
    return ambientPending.get(id) ?? ambientWriting.get(id) ?? ambientSaved.has(id);
  }
  async function toggleAmbientGroup(id) {
    ambientPending.set(id, !ambientSelected(id));
    ambientEpoch++;
    syncAmbientButtons?.();
    if (ambientWriting.size) return;
    const requested = /* @__PURE__ */ new Map();
    while (ambientPending.size && !signal.aborted) {
      ambientWriting = new Map(ambientPending);
      ambientPending.clear();
      const next = new Set(ambientSaved);
      for (const [group, allowed] of ambientWriting) {
        requested.set(group, allowed);
        if (allowed) next.add(group);
        else next.delete(group);
      }
      try {
        await ctx.setConfig("world:qqmote:ambient", { "worlds.qqmote.ambient.groups": [...next].join(", ") });
        if (signal.aborted) return;
        ambientSaved = next;
      } catch {
        if (signal.aborted) return;
        try {
          const current = await ctx.invoke("overview", []);
          if (signal.aborted) return;
          ambientSaved = new Set(current.ambient.groups);
        } catch {
          if (signal.aborted) return;
          ambientPending.clear();
          ambientUnknown = true;
          ui.toast(t.channelsAmbientUnknown, "bad");
        }
      } finally {
        ambientEpoch++;
        ambientWriting.clear();
        if (!signal.aborted) syncAmbientButtons?.();
      }
    }
    if (signal.aborted || ambientUnknown) return;
    const failed = [...requested].filter(([group, allowed]) => ambientSaved.has(group) !== allowed);
    if (failed.length) ui.toast(fillTemplate(t.channelsAmbientFailed, { groups: failed.map(([id2]) => id2).join(", ") }), "bad");
    else ui.toast(t.channelsAmbientSaved);
    if (hasMonitor) scheduleFeed();
  }
  function renderGroupsEditor(hostEl, inDrawer) {
    let chosen = new Set(groupsPage.selected);
    let busy = false;
    let onlySelected = false;
    const container = ui.h("div", "un-qqm-manage-panel");
    const toolbar = ui.rowbar();
    const search = ui.input({ type: "search", cls: "grow", placeholder: t.search, onInput: renderRows });
    search.setAttribute("aria-label", t.search);
    const addBtn = qqmBtn(ctx, t.manual, "nori-sprout-plus", { size: "sm", onClick: addManual });
    const reloadBtn = qqmBtn(ctx, t.refresh, "nori-petal-refresh", {
      size: "sm",
      iconOnly: true,
      onClick: () => {
        void reloadGroups();
      }
    });
    toolbar.append(search, addBtn, reloadBtn);
    const issue = ui.msgline(t.unavailable, true);
    issue.setAttribute("role", "alert");
    const listBox = ui.h("div", "un-qqm-group-check-list");
    const emptyLine = ui.msgline(t.noResults);
    const footer = ui.h("div", "un-qqm-manage-footer");
    const onlyCb = ui.checkbox(t.selectedOnly, {
      onChange: (checked) => {
        onlySelected = checked;
        renderRows();
      }
    });
    const summaryLine = ui.h("span", "un-qqm-desc un-qqm-tabular");
    summaryLine.setAttribute("role", "status");
    const saveBtn = qqmBtn(ctx, t.save, "nori-bloom-check", {
      variant: "primary",
      size: "sm",
      onClick: () => {
        void saveGroups();
      }
    });
    footer.append(onlyCb.el, summaryLine, saveBtn);
    const permission = ui.h("p", "un-qqm-scope-note");
    container.append(permission, toolbar, issue, listBox, emptyLine, footer);
    hostEl.replaceChildren(container);
    const known = /* @__PURE__ */ new Map();
    function syncKnown() {
      known.clear();
      for (const g of groupsPage.groups ?? []) known.set(g.id, g.name);
      for (const id of groupsPage.selected) if (!known.has(id)) known.set(id, t.unlisted);
      for (const id of chosen) if (!known.has(id)) known.set(id, t.unlisted);
      issue.hidden = groupsPage.groups !== null && groupsPage.groups !== void 0;
    }
    function isDirty() {
      return chosen.size !== groupsPage.selected.length || [...chosen].some((id) => !groupsPage.selected.includes(id));
    }
    function updateSummary() {
      const parts = [`${t.selected} ${chosen.size}`];
      if (groupsPage.groups) parts.push(`${t.discovered} ${groupsPage.groups.length}`);
      if (groupsPage.listening.length) parts.push(`${t.listening} ${groupsPage.listening.length}`);
      summaryLine.textContent = parts.join(" \xB7 ");
      saveBtn.disabled = busy || !isDirty();
    }
    const isAmbientUnsupported = () => connInfo.mode === "standard" || connInfo.delivery === "isolated" && !connInfo.enhancements?.includes("ambient");
    syncAmbientButtons = () => {
      const unsupported = isAmbientUnsupported();
      const status = ambientUnknown ? t.channelsAmbientUnknown : !overview.ambient.enabled ? t.ambientDisabled : connInfo.mode === "standard" ? t.tuningAmbientStandardNote : connInfo.delivery === "isolated" && !connInfo.enhancements?.includes("ambient") ? t.ambientUnavailable : "";
      permission.textContent = [t.channelsGroupNote, status].filter(Boolean).join(" ");
      for (const btn of listBox.querySelectorAll("button[data-ambient-id]")) {
        const id = btn.dataset.ambientId;
        const selected = ambientSelected(id);
        btn.disabled = busy || unsupported || ambientUnknown || !groupsPage.selected.includes(id) || !groupsPage.listening.includes(id);
        if (unsupported) {
          btn.classList.remove("is-active");
          btn.setAttribute("aria-pressed", "false");
          btn.setAttribute("aria-busy", "false");
          btn.title = connInfo.mode === "standard" ? t.tuningAmbientStandardNote : t.ambientUnavailable;
          btn.textContent = `${t.modeAmbient} \xB7 ${t.standardUnsupportedShort}`;
          continue;
        }
        btn.title = ambientUnknown ? t.channelsAmbientUnknown : !groupsPage.selected.includes(id) ? t.pending : "";
        btn.classList.toggle("is-active", selected);
        btn.setAttribute("aria-pressed", String(selected));
        const writing = ambientWriting.has(id) || ambientPending.has(id);
        btn.setAttribute("aria-busy", String(writing));
        btn.textContent = writing ? `${t.modeAmbient} \u2026` : !groupsPage.selected.includes(id) ? `${t.modeAmbient} \xB7 ${t.pending}` : !groupsPage.listening.includes(id) ? `${t.modeAmbient} \xB7 ${t.notListening}` : t.channelsAmbientToggle;
      }
    };
    function renderRows() {
      const q = search.value.trim().toLowerCase();
      const entries = [...known.entries()].sort((a, b) => {
        const aSel = chosen.has(a[0]) ? 0 : 1;
        const bSel = chosen.has(b[0]) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        return a[0].localeCompare(b[0]);
      });
      const nodes = [];
      for (const [id, name] of entries) {
        if (onlySelected && !chosen.has(id)) continue;
        if (q && !(id.includes(q) || name.toLowerCase().includes(q))) continue;
        const row = ui.h("div", "un-qqm-group-check-row");
        tintChannel(row, id);
        const label = ui.h("label", "un-qqm-group-check-label");
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.dataset.choice = id;
        input.checked = chosen.has(id);
        input.disabled = busy;
        input.addEventListener("change", () => {
          if (input.checked) chosen.add(id);
          else chosen.delete(id);
          renderRows();
        }, { signal });
        const info = ui.h("div", "un-qqm-group-check-info");
        info.append(
          ui.h("span", "un-qqm-group-check-name", name),
          ui.h("span", "un-qqm-chan-sub mono", id)
        );
        label.append(input, info);
        const right = ui.h("div", "un-qqm-group-check-right");
        const isListening = groupsPage.listening.includes(id);
        const isSaved = groupsPage.selected.includes(id);
        const stateText = isListening && chosen.has(id) ? t.listening : chosen.has(id) !== isSaved ? t.pending : t.inactive;
        right.append(ui.pill(stateText, isListening && chosen.has(id) ? "on" : "plain"));
        if (chosen.has(id)) {
          const ambBtn = doc.createElement("button");
          ambBtn.type = "button";
          ambBtn.className = "un-qqm-chip-btn";
          ambBtn.dataset.ambientId = id;
          ambBtn.dataset.choice = `ambient:${id}`;
          ambBtn.setAttribute("aria-label", `${t.channelsAmbientToggle} \xB7 ${name} \xB7 ${id}`);
          ambBtn.textContent = isSaved ? t.channelsAmbientToggle : `${t.modeAmbient} \xB7 ${t.pending}`;
          ambBtn.disabled = busy;
          ambBtn.addEventListener("click", () => {
            if (!busy && !isAmbientUnsupported()) void toggleAmbientGroup(id);
          }, { signal });
          right.append(ambBtn);
        }
        row.append(label, right);
        nodes.push(row);
      }
      replaceChoices(listBox, ...nodes);
      syncAmbientButtons?.();
      emptyLine.hidden = nodes.length > 0;
      updateSummary();
    }
    function addManual() {
      const id = search.value.trim();
      if (!isValidQqId(id)) {
        ui.toast(t.badId, "bad");
        search.focus();
        return;
      }
      if (!known.has(id)) known.set(id, t.unlisted);
      chosen.add(id);
      search.value = "";
      renderRows();
    }
    async function reloadGroups() {
      if (busy) return;
      const epoch = ambientEpoch;
      busy = true;
      listBox.inert = true;
      const lock = ui.disable(search, addBtn, reloadBtn, saveBtn);
      try {
        const next = await ctx.invoke("overview", []);
        if (signal.aborted) return;
        overview = next;
        groupsPage = next.groupsPage;
        channels = next.channels;
        acceptAmbient(next.ambient.groups, epoch);
        chosen = new Set(groupsPage.selected);
        syncKnown();
        renderHeaderStats();
        if (hasMonitor && !resetMissingChannel()) renderRail();
      } catch (e) {
        if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, "bad");
      } finally {
        busy = false;
        listBox.inert = false;
        lock.dispose();
        if (!signal.aborted && container.isConnected) renderRows();
      }
    }
    async function saveGroups() {
      if (busy) return;
      busy = true;
      listBox.inert = true;
      const lock = ui.disable(search, addBtn, reloadBtn, saveBtn);
      try {
        const res = await ctx.invoke(
          "saveGroups",
          [groupsPage.revision, [...chosen]]
        );
        if (signal.aborted) return;
        groupsPage = { ...groupsPage, ...res.groupsPage };
        channels = res.channels;
        stats = res.stats;
        chosen = new Set(groupsPage.selected);
        syncKnown();
        renderHeaderStats();
        if (hasMonitor && !resetMissingChannel()) {
          renderRail();
          void loadFeed(currentBefore);
        }
        ui.toast(t.saved);
        if (inDrawer) void ctx.refresh();
      } catch (e) {
        if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.saveError, "bad");
      } finally {
        busy = false;
        listBox.inert = false;
        lock.dispose();
        if (!signal.aborted && container.isConnected) renderRows();
      }
    }
    search.addEventListener("keydown", (ev) => {
      if (!ev.isComposing && ev.key === "Enter" && isValidQqId(search.value.trim())) {
        ev.preventDefault();
        addManual();
      }
    }, { signal });
    syncKnown();
    renderRows();
    return isDirty;
  }
  function renderDmEditor(hostEl) {
    let draftEnabled = dmState.enabled;
    let busy = false;
    const wrap = ui.h("div", "un-qqm-manage-panel");
    const settingsBar = ui.h("div", "un-qqm-dm-settings-bar");
    const dmEnabledCb = ui.checkbox(t.dmEnabled, {
      checked: draftEnabled,
      onChange: (checked) => {
        draftEnabled = checked;
        syncDmUi();
      }
    });
    const maxInput = ui.input({
      type: "number",
      value: String(dmState.maxPer10Minutes),
      cls: "mono un-qqm-num-input",
      onInput: syncDmUi
    });
    maxInput.min = "1";
    maxInput.max = "256";
    maxInput.step = "1";
    const maxField = ui.h("label", "un-qqm-dm-rate-field");
    maxField.append(ui.h("span", "un-qqm-field-label", t.dmMaxPer10Minutes), maxInput);
    settingsBar.append(dmEnabledCb.el, maxField, ui.pill(t.tuningColdTag, "plain"));
    const saveBtns = ui.h("div", "un-qqm-actions");
    const saveOnlyBtn = qqmBtn(ctx, t.tuningSaveOnly, "nori-bloom-check", {
      size: "sm",
      onClick: () => {
        void saveDm(false);
      }
    });
    const savePrimaryBtn = qqmBtn(ctx, connInfo.enabled ? t.tuningSaveRestart : t.save, "nori-bloom-check", {
      variant: "primary",
      size: "sm",
      onClick: () => {
        void saveDm(connInfo.enabled);
      }
    });
    saveBtns.append(saveOnlyBtn, savePrimaryBtn);
    const pickerWrap = ui.h("div");
    const picker2 = createFriendPicker(ctx, {
      t,
      initialSelected: dmState.allowUsers,
      savedSelected: dmState.allowUsers,
      friends: dmState.friends,
      actionButton: saveBtns,
      onRefresh: async () => {
        const res = await ctx.invoke("friends", []);
        dmState.friends = res.friends;
        return res.friends;
      },
      onChange: () => {
        syncDmUi();
      }
    });
    pickerWrap.append(picker2.el);
    wrap.append(settingsBar, pickerWrap);
    hostEl.replaceChildren(wrap);
    function isDirty() {
      const ids = picker2.getSelected();
      const usersChanged = ids.length !== dmState.allowUsers.length || ids.some((id) => !dmState.allowUsers.includes(id));
      return draftEnabled !== dmState.enabled || Number(maxInput.value) !== dmState.maxPer10Minutes || usersChanged;
    }
    function syncDmUi() {
      const dirty = isDirty();
      pickerWrap.classList.toggle("is-muted", !draftEnabled);
      saveOnlyBtn.hidden = !(dirty && connInfo.enabled);
      saveOnlyBtn.disabled = busy || !dirty;
      savePrimaryBtn.disabled = busy || !dirty;
    }
    syncDmUi();
    async function saveDm(withRestart) {
      if (busy || signal.aborted) return;
      const parsedMax = Number(maxInput.value.trim());
      if (!Number.isSafeInteger(parsedMax) || parsedMax < 1 || parsedMax > 256) {
        ui.toast(t.tuningBadRange, "bad");
        maxInput.focus();
        return;
      }
      const nextUsers = picker2.getSelected();
      const patch = {};
      if (draftEnabled !== dmState.enabled) patch["worlds.qqmote.dm.enabled"] = draftEnabled;
      if (parsedMax !== dmState.maxPer10Minutes) patch["worlds.qqmote.dm.maxPer10Minutes"] = parsedMax;
      const usersChanged = nextUsers.length !== dmState.allowUsers.length || nextUsers.some((id) => !dmState.allowUsers.includes(id));
      if (usersChanged) patch["worlds.qqmote.dm.allowUsers"] = nextUsers.join(", ");
      if (!Object.keys(patch).length) return;
      busy = true;
      const lock = ui.disable(saveOnlyBtn, savePrimaryBtn, dmEnabledCb.input, maxInput);
      let written = false;
      picker2.setDisabled(true);
      try {
        await ctx.setConfig("world:qqmote:dm", patch);
        written = true;
        if (signal.aborted) return;
        dmState.enabled = draftEnabled;
        dmState.maxPer10Minutes = parsedMax;
        dmState.allowUsers = nextUsers;
        picker2.setSaved(nextUsers);
        renderHeaderStats();
        if (withRestart && connInfo.enabled) {
          await ctx.invoke("reconnect", []);
          if (signal.aborted) return;
          await ctx.refresh();
          ui.toast(t.tuningRestarted);
          if (overview.hasMonitor) void refreshAll();
        } else {
          ui.toast(t.channelsDmSaved);
        }
      } catch (e) {
        if (!signal.aborted) ui.toast(written ? t.savedReconnectFailed : e instanceof Error ? e.message : t.saveError, "bad");
      } finally {
        busy = false;
        picker2.setDisabled(false);
        lock.dispose();
        syncDmUi();
      }
    }
    return isDirty;
  }
  function mountManager(body, inDrawer) {
    const tabBar = ui.h("div", "un-qqm-seg");
    const groups = ui.h("div");
    const dm = ui.h("div");
    dm.hidden = true;
    const gTab = doc.createElement("button");
    gTab.type = "button";
    gTab.className = "un-qqm-seg-btn is-active";
    gTab.setAttribute("aria-pressed", "true");
    gTab.textContent = t.channelsGroupsTab;
    const dTab = doc.createElement("button");
    dTab.type = "button";
    dTab.className = "un-qqm-seg-btn";
    dTab.setAttribute("aria-pressed", "false");
    dTab.textContent = t.channelsDmTab;
    const groupsDirty = renderGroupsEditor(groups, inDrawer);
    let dmDirty;
    managerDirty = () => groupsDirty() || !!dmDirty?.();
    function switchTab(showDm) {
      if (showDm) dmDirty ??= renderDmEditor(dm);
      groups.hidden = showDm;
      dm.hidden = !showDm;
      gTab.classList.toggle("is-active", !showDm);
      gTab.setAttribute("aria-pressed", String(!showDm));
      dTab.classList.toggle("is-active", showDm);
      dTab.setAttribute("aria-pressed", String(showDm));
    }
    gTab.addEventListener("click", () => switchTab(false), { signal });
    dTab.addEventListener("click", () => switchTab(true), { signal });
    tabBar.append(gTab, dTab);
    body.append(tabBar, groups, dm);
  }
  function openManageDrawer() {
    detailSerial++;
    activeDrawer?.dispose();
    const body = ui.h("div", "un-qqm-drawer-body");
    mountManager(body, true);
    activeDrawer = panelDrawer(ctx, t.channelsManageTitle, body, () => {
      managerDirty = void 0;
      syncAmbientButtons = void 0;
    });
  }
  renderHeaderStats();
  renderRail();
  renderModeBar();
  void loadFeed(void 0, false);
  ctx.stream({ message: scheduleFeed });
}

// src/active-hours.ts
function parseActiveHours(spec) {
  if (!spec.trim()) return null;
  const match = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*-\s*([01]?\d|2[0-4]):([0-5]\d)\s*$/.exec(spec);
  if (!match) return;
  const start = Number(match[1]) * 60 + Number(match[2]);
  const end = Number(match[3]) * 60 + Number(match[4]);
  if (end > 1440) return;
  return { start, end };
}

// src/limit-presets.ts
var LIMIT_RANGES = {
  minIntervalSec: [10, 0, 600],
  maxQuickFollows: [1, 0, 10],
  maxPer180Sec: [5, 1, 256],
  maxPer40Minutes: [20, 1, 1024],
  backoffBaseSec: [30, 1, 300],
  backoffMaxSec: [300, 1, 3600],
  resetQuietMinutes: [15, 1, 1440],
  repeatSec: [60, 0, 600],
  maxGroupPer10Minutes: [20, 1, 1024],
  maxGlobalPer5Sec: [3, 1, 256],
  maxGlobalPerMinute: [16, 1, 1024],
  maxSendsPer5Minutes: [12, 1, 1024],
  maxDaily: [0, 0, 1e4],
  resetHour: [8, 0, 23]
};
var LIMIT_KEYS = Object.keys(LIMIT_RANGES);
var DEFAULT_LIMITS = {
  minIntervalSec: 10,
  maxQuickFollows: 1,
  maxPer180Sec: 5,
  maxPer40Minutes: 20,
  backoffBaseSec: 30,
  backoffMaxSec: 300,
  resetQuietMinutes: 15,
  repeatSec: 60,
  maxGroupPer10Minutes: 20,
  maxGlobalPer5Sec: 3,
  maxGlobalPerMinute: 16,
  maxSendsPer5Minutes: 12,
  maxDaily: 0,
  resetHour: 8,
  muteOnConflict: false,
  pauseAfterError: false
};
var PRESET_RATE_KEYS = [
  "maxSendsPer5Minutes",
  "maxGroupPer10Minutes",
  "maxPer180Sec",
  "maxPer40Minutes",
  "minIntervalSec",
  "maxQuickFollows",
  "backoffBaseSec",
  "backoffMaxSec",
  "resetQuietMinutes",
  "repeatSec",
  "maxGlobalPer5Sec",
  "maxGlobalPerMinute"
];
var LIMIT_PRESET_PATCHES = {
  quiet: {
    maxSendsPer5Minutes: 6,
    maxGroupPer10Minutes: 10,
    maxPer180Sec: 3,
    maxPer40Minutes: 12,
    minIntervalSec: 20,
    maxQuickFollows: 0,
    backoffBaseSec: 60,
    backoffMaxSec: 600,
    resetQuietMinutes: 20,
    repeatSec: 120,
    maxGlobalPer5Sec: 2,
    maxGlobalPerMinute: 10
  },
  daily: {
    maxSendsPer5Minutes: 12,
    maxGroupPer10Minutes: 20,
    maxPer180Sec: 5,
    maxPer40Minutes: 20,
    minIntervalSec: 10,
    maxQuickFollows: 1,
    backoffBaseSec: 30,
    backoffMaxSec: 300,
    resetQuietMinutes: 15,
    repeatSec: 60,
    maxGlobalPer5Sec: 3,
    maxGlobalPerMinute: 16
  },
  active: {
    maxSendsPer5Minutes: 24,
    maxGroupPer10Minutes: 40,
    maxPer180Sec: 10,
    maxPer40Minutes: 60,
    minIntervalSec: 3,
    maxQuickFollows: 3,
    backoffBaseSec: 15,
    backoffMaxSec: 180,
    resetQuietMinutes: 10,
    repeatSec: 20,
    maxGlobalPer5Sec: 5,
    maxGlobalPerMinute: 30
  }
};
var GROUP_OVERRIDE_NUM_KEYS = [
  "maxSendsPer5Minutes",
  "maxGroupPer10Minutes",
  "maxPer180Sec",
  "minIntervalSec"
];
function detectLimitPreset(limits) {
  if (limits.maxDaily !== 0) return "custom";
  for (const id of ["daily", "quiet", "active"]) {
    const patch = LIMIT_PRESET_PATCHES[id];
    if (PRESET_RATE_KEYS.every((key) => limits[key] === patch[key])) return id;
  }
  return "custom";
}
function applyLimitPresetToLimits(current, preset) {
  return { ...current, ...LIMIT_PRESET_PATCHES[preset], maxDaily: 0 };
}
function resolveEffectiveGroupLimits(globalLimits, override) {
  if (!override) return { ...globalLimits };
  if (override.preset !== "custom") {
    return { ...globalLimits, ...LIMIT_PRESET_PATCHES[override.preset] };
  }
  const out = { ...globalLimits };
  for (const key of GROUP_OVERRIDE_NUM_KEYS) {
    const val = override[key];
    if (typeof val === "number" && Number.isSafeInteger(val)) out[key] = val;
  }
  out.maxPer40Minutes = Math.max(globalLimits.maxPer40Minutes, out.maxPer180Sec);
  out.maxGlobalPerMinute = Math.max(globalLimits.maxGlobalPerMinute, Math.ceil(out.maxGroupPer10Minutes / 2));
  return out;
}
function serializeGroupLimits(map) {
  if (!map) return "";
  const keys = Object.keys(map).sort((a, b) => a.localeCompare(b));
  if (!keys.length) return "";
  const sorted = {};
  for (const key of keys) sorted[key] = map[key];
  return JSON.stringify(sorted);
}
var PARTIAL_FALLBACK_LABELS = {
  send_limit: "\u9650\u6D41\u62E6\u622A",
  cancelled: "\u5DF2\u53D6\u6D88",
  conflict: "\u89E6\u53D1\u51B2\u7A81\u9759\u9ED8",
  backoff: "\u6682\u505C\u9000\u907F\u4E2D",
  platform_rejected: "\u5E73\u53F0\u62D2\u7EDD",
  unknown_receipt: "\u56DE\u6267\u672A\u786E\u8BA4",
  second_bubble_failed: "\u7B2C\u4E8C\u6C14\u6CE1\u53D1\u9001\u5931\u8D25",
  sticker_failed: "\u72EC\u7ACB\u8868\u60C5\u53D1\u9001\u5931\u8D25"
};
function fmtTpl(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => k in vars ? String(vars[k]) : `{${k}}`);
}
function fmtAgo(t, atMs, nowMs) {
  const sec = Math.max(0, Math.floor((nowMs - atMs) / 1e3));
  if (sec < 5) return t.quotaAgoJustNow;
  if (sec < 60) return fmtTpl(t.quotaAgoSec, { sec });
  return fmtTpl(t.quotaAgoMin, { min: Math.floor(sec / 60) });
}
function blockReasonText(t, reason) {
  if (reason === "conflict") return t.quotaReasonConflict;
  if (reason === "backoff") return t.quotaReasonBackoff;
  return t.quotaReasonSend;
}
function formatQuotaStatusLines(t, snap, opts) {
  const nowMs = opts.nowMs ?? Date.now();
  const elapsedMs = Math.max(0, opts.elapsedMs ?? 0);
  const header = fmtTpl(opts.isDm ? t.quotaHeaderDm : t.quotaHeaderGroup, {
    used: snap.used,
    limit: snap.limit
  });
  const lines = [];
  if (snap.attempted === 0 && snap.reserved === 0) {
    lines.push(t.quotaIdleLine);
  } else if (snap.reserved > 0) {
    lines.push(fmtTpl(t.quotaAttemptedReservedLine, { attempted: snap.attempted, reserved: snap.reserved }));
  } else {
    lines.push(fmtTpl(t.quotaAttemptedLine, { attempted: snap.attempted }));
  }
  if (snap.nextRecoverMs !== null && snap.attempted > 0) {
    const remainSec = Math.max(0, Math.ceil((snap.nextRecoverMs - elapsedMs) / 1e3));
    if (remainSec >= 60) {
      lines.push(fmtTpl(t.quotaRecoverMinSecLine, { min: Math.floor(remainSec / 60), sec: remainSec % 60 }));
    } else {
      lines.push(fmtTpl(t.quotaRecoverSecLine, { sec: remainSec }));
    }
  }
  let tone = "ok";
  if (snap.block === "conflict") {
    lines.push(t.quotaBlockedConflictLine);
    tone = "danger";
  } else if (snap.block === "backoff") {
    lines.push(t.quotaBlockedBackoffLine);
    tone = "danger";
  } else if (snap.remaining <= 0) {
    lines.push(t.quotaBlockedSendLine);
    tone = "danger";
  } else if (snap.autoMergeSingleBubble || snap.remaining === 1) {
    lines.push(t.quotaMergeLine);
    tone = "warn";
  } else if (opts.splitBubbles) {
    lines.push(fmtTpl(t.quotaSplitReadyLine, { remaining: snap.remaining }));
  } else {
    lines.push(fmtTpl(t.quotaSingleReadyLine, { remaining: snap.remaining }));
  }
  const notes = [];
  if (snap.lastBlockReason && typeof snap.lastBlockAtMs === "number") {
    notes.push(fmtTpl(t.quotaLastBlockLine, {
      reason: blockReasonText(t, snap.lastBlockReason),
      ago: fmtAgo(t, snap.lastBlockAtMs, nowMs)
    }));
  }
  if (snap.lastPartialReason && typeof snap.lastPartialAtMs === "number") {
    notes.push(fmtTpl(t.quotaLastPartialLine, {
      reason: PARTIAL_FALLBACK_LABELS[snap.lastPartialReason] ?? snap.lastPartialReason,
      ago: fmtAgo(t, snap.lastPartialAtMs, nowMs)
    }));
  }
  return { header, lines, notes, tone };
}

// webui/tuning.ts
function cloneLimits(raw) {
  return { ...DEFAULT_LIMITS, ...raw ?? {} };
}
function cloneGroupLimits(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [gid, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.preset !== "custom") {
      out[gid] = { preset: entry.preset };
      continue;
    }
    const copy = { preset: "custom" };
    for (const k of GROUP_OVERRIDE_NUM_KEYS) {
      if (typeof entry[k] === "number" && Number.isSafeInteger(entry[k])) copy[k] = entry[k];
    }
    out[gid] = copy;
  }
  return out;
}
function cloneCfg(cfg) {
  return {
    wakeWords: cfg.wakeWords,
    wakeOnReply: cfg.wakeOnReply,
    ignoreUsers: cfg.ignoreUsers,
    sharedBotPeers: (cfg.sharedBotPeers ?? []).map((r) => ({
      userId: r.userId,
      ...r.botName ? { botName: r.botName } : {},
      markers: [...r.markers],
      ...r.matchActionPrefix ? { matchActionPrefix: true } : {}
    })),
    backfill: cfg.backfill,
    sharedAccount: {
      enabled: cfg.sharedAccount.enabled,
      label: cfg.sharedAccount.label,
      wakeOnOwner: cfg.sharedAccount.wakeOnOwner === true
    },
    media: { ...cfg.media },
    limits: cloneLimits(cfg.limits),
    groupLimits: cloneGroupLimits(cfg.groupLimits),
    scene: {
      ...cfg.scene,
      standardMode: cfg.scene?.standardMode === "compact" ? "compact" : "incremental"
    },
    split: {
      enabled: cfg.split?.enabled !== void 0 ? cfg.split.enabled : cfg.scene?.splitBubbles !== false,
      allowInSharedAccount: cfg.split?.allowInSharedAccount === true,
      maxParts: cfg.split?.maxParts ?? 3,
      pace: cfg.split?.pace === "none" || cfg.split?.pace === "fast" || cfg.split?.pace === "slow" ? cfg.split.pace : "normal",
      maxTotalSec: cfg.split?.maxTotalSec ?? 8
    },
    proactive: {
      enabled: cfg.proactive?.enabled !== false,
      filterMode: cfg.proactive?.filterMode === "custom" ? "custom" : "all",
      allowGroups: cfg.proactive?.allowGroups ?? "",
      allowUsers: cfg.proactive?.allowUsers ?? "",
      allowUnlisted: cfg.proactive?.allowUnlisted === true
    },
    ambient: { ...cfg.ambient },
    archive: { ...cfg.archive },
    digest: { ...cfg.digest, maxGlobalPerDay: cfg.digest?.maxGlobalPerDay ?? 24 },
    signature: {
      enabled: cfg.signature?.enabled === true,
      position: cfg.signature?.position === "prefix" ? "prefix" : "suffix",
      mode: cfg.signature?.mode === "random" || cfg.signature?.mode === "template" ? cfg.signature.mode : "static",
      text: cfg.signature?.text ?? "",
      separator: cfg.signature?.separator === "space" || cfg.signature?.separator === "newline" ? cfg.signature.separator : "none",
      applyToDm: cfg.signature?.applyToDm === true,
      remoteUrl: cfg.signature?.remoteUrl ?? ""
    },
    poke: {
      mode: cfg.poke?.mode === "fixed" || cfg.poke?.mode === "llm" ? cfg.poke.mode : "off",
      fixedReplies: cfg.poke?.fixedReplies ?? "",
      llmPrompt: cfg.poke?.llmPrompt ?? "",
      includeContext: cfg.poke?.includeContext === true,
      allowDm: cfg.poke?.allowDm === true,
      cooldownSec: cfg.poke?.cooldownSec ?? 20
    },
    welcome: {
      mode: cfg.welcome?.mode === "fixed" || cfg.welcome?.mode === "llm" ? cfg.welcome.mode : "off",
      groups: cfg.welcome?.groups ?? "",
      fixedReplies: cfg.welcome?.fixedReplies ?? "",
      llmPrompt: cfg.welcome?.llmPrompt ?? "",
      includeContext: cfg.welcome?.includeContext === true,
      mentionNewMember: cfg.welcome?.mentionNewMember !== false,
      cooldownSec: cfg.welcome?.cooldownSec ?? 15
    }
  };
}
function serializePeers(list) {
  return list.length ? JSON.stringify(list) : "";
}
function previewSignatureText(sig, sampleBody, remoteTag, timeZone) {
  const sep = sig.separator === "space" ? " " : sig.separator === "newline" ? "\n" : "";
  const now = /* @__PURE__ */ new Date();
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: timeZone || void 0,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const hhmm = `${parts.hour}:${parts.minute}`;
  const mmdd = `${parts.month}-${parts.day}`;
  const ymd = `${parts.year}-${mmdd}`;
  const weekdays = ["\u5468\u65E5", "\u5468\u4E00", "\u5468\u4E8C", "\u5468\u4E09", "\u5468\u56DB", "\u5468\u4E94", "\u5468\u516D"];
  const wd = weekdays[(/* @__PURE__ */ new Date(`${ymd}T00:00:00Z`)).getUTCDay()] ?? "\u5468\u4E00";
  const hasRemote = !!sig.remoteUrl.trim();
  let rendered = "";
  if (sig.mode === "static") {
    rendered = sig.text.trim() || (hasRemote ? remoteTag : "");
  } else if (sig.mode === "random") {
    const first = sig.text.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    rendered = first ?? (hasRemote ? remoteTag : "");
  } else {
    const tpl = sig.text.trim() || (hasRemote ? "{remote}" : "");
    rendered = tpl.replace(/\{\{?time\}?\}/gi, hhmm).replace(/\{\{?date\}?\}/gi, mmdd).replace(/\{\{?ymd\}?\}/gi, ymd).replace(/\{\{?weekday\}?\}/gi, wd).replace(/\{\{?remote\}?\}/gi, hasRemote ? remoteTag : "").replace(/\{\{?pick:([^{}]{1,200})\}?\}/gi, (_f, body) => body.split("|").map((s) => s.trim()).find(Boolean) ?? "");
  }
  const clean = rendered.replace(/[\r\n\t]+/g, " ").trim().slice(0, 48);
  if (!clean) return sampleBody;
  return sig.position === "prefix" ? `${clean}${sep}${sampleBody}` : `${sampleBody}${sep}${clean}`;
}
function normList(raw, bySpace = false) {
  return (bySpace ? splitIdInput(raw) : splitTokenInput(raw)).join(", ");
}
function overlayEdits(saved, edited, paths, prefix = "worlds.qqmote") {
  for (const key in saved) {
    const path = `${prefix}.${key}`;
    const a = saved[key], b = edited[key];
    if (paths.has(path)) saved[key] = b;
    else if (path !== "worlds.qqmote.groupLimits" && a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a)) {
      overlayEdits(a, b, paths, path);
    }
  }
}
async function mountTuning(ctx) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  let snap = await ctx.invoke("load", []);
  if (signal.aborted) return;
  const { t } = snap;
  let baseline = cloneCfg(snap.cfg);
  let draft = cloneCfg(snap.cfg);
  let saving = false;
  const pendingRestart = /* @__PURE__ */ new Set();
  const coldFields = [
    { key: "scene.maxLines", label: t.sceneMaxLines, read: (cfg) => cfg.scene.maxLines },
    { key: "scene.maxTokens", label: t.sceneMaxTokens, read: (cfg) => cfg.scene.maxTokens },
    { key: "scene.maxAgeHours", label: t.sceneMaxAgeHours, read: (cfg) => cfg.scene.maxAgeHours },
    { key: "sharedAccount.enabled", label: t.shared, read: (cfg) => cfg.sharedAccount.enabled },
    { key: "sharedAccount.label", label: t.sharedLabel, read: (cfg) => cfg.sharedAccount.label.trim() || "\u53F7\u4E3B" }
  ];
  let readbackFailed = false;
  let saveReport = "";
  const groups = [
    { key: "qqmote", id: "world:qqmote", label: t.tuningBaseGroup },
    { key: "proactive", id: "world:qqmote:proactive", label: t.tuningCardProactive },
    { key: "limits", id: "world:qqmote:limits", label: t.tuningCardLimits },
    { key: "split", id: "world:qqmote:split", label: t.tuningCardSplit },
    { key: "ambient", id: "world:qqmote:ambient", label: t.tuningCardAmbient },
    { key: "archive", id: "world:qqmote:archive", label: t.tuningCardArchive },
    { key: "signature", id: "world:qqmote:signature", label: t.tuningCardSignature },
    { key: "notices", id: "world:qqmote:notices", label: t.tuningCardNotices }
  ];
  const foldSheets = [];
  const root = ui.h("div", "un-qqm-root");
  function makeFold(id, title, icon, tagText, tagTone, defaultOpen) {
    const sheet = ui.foldSheet(id, { title, defaultOpen });
    const h3 = sheet.el.querySelector("summary > h3");
    if (h3) {
      h3.prepend(svgIcon(doc, icon, 15, "un-qqm-icon"));
      h3.append(ui.pill(tagText, tagTone));
    }
    foldSheets.push(sheet);
    return sheet;
  }
  function memoFold(id, title) {
    const key = `adv:${id}`;
    const el = doc.createElement("details");
    el.className = "un-qqm-adv-fold";
    el.open = ctx.memo.get(key, false);
    const summary = doc.createElement("summary");
    const tagEl = ui.h("span", "un-qqm-adv-tag", t.tuningAdvBadge);
    const titleEl = ui.h("span", "un-qqm-adv-title", title);
    const note = ui.h("span", "un-qqm-adv-note un-qqm-tabular");
    summary.append(tagEl, titleEl, note);
    const body = ui.h("div", "un-qqm-adv-body");
    el.append(summary, body);
    el.addEventListener("toggle", () => {
      ctx.memo.set(key, el.open);
    }, { signal });
    return { el, note, body };
  }
  function toggleRow(cb, badge) {
    const row = ui.h("div", "un-qqm-toggle-row");
    row.append(cb.el);
    if (badge) row.append(badge);
    return row;
  }
  const numbers = integerFields(ctx, syncUi, t.tuningBadRange);
  const { numInput } = numbers;
  function fieldBox(label, control) {
    const box = ui.h("label", "un-qqm-field-box");
    box.append(ui.h("span", "un-qqm-field-label", label), control);
    return box;
  }
  const headCard = ui.h("section", "un-qqm-card un-qqm-tuning-head");
  const headTitleRow = ui.h("div", "un-qqm-tuning-head-top");
  const headTitle = ui.h("h3", "un-qqm-card-title");
  headTitle.append(svgIcon(doc, "nori-bloom-gear", 16, "un-qqm-icon"), ui.h("span", null, t.tuningTitle));
  const foldTools = ui.h("div", "un-qqm-fold-tools");
  const expandAllBtn = qqmBtn(ctx, t.tuningExpandAll, void 0, {
    size: "sm",
    onClick: () => {
      for (const s of foldSheets) s.el.open = true;
    }
  });
  const collapseAllBtn = qqmBtn(ctx, t.tuningCollapseAll, void 0, {
    size: "sm",
    onClick: () => {
      for (const s of foldSheets) s.el.open = false;
    }
  });
  const reloadBtn = qqmBtn(ctx, t.refreshLog, "nori-petal-refresh", {
    size: "sm",
    iconOnly: true,
    onClick: () => {
      void reloadSnapshot();
    }
  });
  foldTools.append(expandAllBtn, collapseAllBtn, reloadBtn);
  headTitleRow.append(headTitle, foldTools);
  const presetRow = ui.h("div", "un-qqm-preset-row");
  presetRow.append(ui.h("span", "un-qqm-filter-label", t.tuningPresetsLabel));
  const presetQuiet = qqmBtn(ctx, t.tuningPresetQuiet, "nori-quiet", {
    size: "sm",
    title: t.tuningPresetQuietTip,
    onClick: () => void applyPreset("quiet", t.tuningPresetQuiet, t.tuningPresetQuietTip)
  });
  const presetDaily = qqmBtn(ctx, t.tuningPresetDaily, "nori-smile", {
    size: "sm",
    title: t.tuningPresetDailyTip,
    onClick: () => void applyPreset("daily", t.tuningPresetDaily, t.tuningPresetDailyTip)
  });
  const presetTest = qqmBtn(ctx, t.tuningPresetTest, "nori-bell", {
    size: "sm",
    title: t.tuningPresetTestTip,
    onClick: () => void applyPreset("test", t.tuningPresetTest, t.tuningPresetTestTip)
  });
  presetRow.append(presetQuiet, presetDaily, presetTest);
  const stdCompatBanner = ui.h("p", "un-qqm-compat-banner", t.tuningStandardBanner);
  headCard.append(headTitleRow, stdCompatBanner, presetRow);
  root.append(headCard);
  const wakeSheet = makeFold("tuning-wake", t.tuningCardWake, "nori-bell", t.tuningHotTag, "on", true);
  const wakeWordsBlock = ui.h("div", "un-qqm-field-block");
  wakeWordsBlock.append(ui.h("div", "un-qqm-field-label", t.names));
  const wakeWordsEditor = createChipEditor(ctx, {
    onPendingChange: syncUi,
    initial: splitTokenInput(draft.wakeWords),
    placeholder: t.tuningWakeWordsPlaceholder,
    addLabel: t.stickersAddTag,
    removePrefix: t.removeItem,
    onChange: (vals) => {
      draft.wakeWords = vals.join(", ");
      syncUi();
    }
  });
  wakeWordsBlock.append(wakeWordsEditor.el);
  const wakeOnReplyCb = ui.checkbox(t.quote, {
    checked: draft.wakeOnReply,
    onChange: (checked) => {
      draft.wakeOnReply = checked;
      syncUi();
    }
  });
  const wakeOnOwnerCb = ui.checkbox(t.sharedWakeOnOwner, {
    checked: draft.sharedAccount.wakeOnOwner,
    onChange: (checked) => {
      draft.sharedAccount.wakeOnOwner = checked;
      syncUi();
    }
  });
  const wakeOnOwnerNeedPill = ui.pill(t.tuningWakeOnOwnerNeedShared, "plain");
  const wakeToggleGrid = ui.h("div", "un-qqm-toggle-grid");
  wakeToggleGrid.append(toggleRow(wakeOnReplyCb), toggleRow(wakeOnOwnerCb, wakeOnOwnerNeedPill));
  const wakeAdv = memoFold("wake", t.tuningAdvWake);
  const ignoreBlock = ui.h("div", "un-qqm-field-block");
  ignoreBlock.append(ui.h("div", "un-qqm-field-label", t.ignoreUsers));
  const ignoreEditor = createChipEditor(ctx, {
    onPendingChange: syncUi,
    initial: splitIdInput(draft.ignoreUsers),
    placeholder: t.tuningIgnorePlaceholder,
    addLabel: t.stickersAddTag,
    removePrefix: t.removeItem,
    mono: true,
    splitBySpace: true,
    validate: (v) => isValidQqId(v) ? null : t.tuningBadQq,
    onChange: (vals) => {
      draft.ignoreUsers = vals.join(", ");
      syncUi();
    }
  });
  ignoreBlock.append(ignoreEditor.el, ui.h("p", "un-qqm-desc", t.tuningIgnoreNote));
  const peerBlock = ui.h("div", "un-qqm-field-block un-qqm-peer-block");
  peerBlock.append(ui.h("div", "un-qqm-field-label", t.tuningPeerTitle));
  const peerListEl = ui.h("div", "un-qqm-peer-list");
  const peerForm = ui.h("div", "un-qqm-peer-form");
  const peerQqInput = ui.input({ placeholder: t.tuningPeerQqPlaceholder, cls: "mono" });
  const peerBotInput = ui.input({ placeholder: t.tuningPeerBotNamePlaceholder });
  const peerMarkersInput = ui.input({ placeholder: t.tuningPeerMarkersPlaceholder });
  for (const input of [peerQqInput, peerBotInput, peerMarkersInput]) input.setAttribute("aria-label", input.placeholder);
  const peerActionCb = ui.checkbox(t.tuningPeerActionPrefix, { checked: false });
  const peerInputs = [peerQqInput, peerBotInput, peerMarkersInput];
  const peerPending = () => peerActionCb.checked || peerInputs.some((n) => !!n.value.trim());
  for (const input of [...peerInputs, peerActionCb.input]) input.addEventListener("input", () => syncUi(), { signal });
  const peerAddBtn = qqmBtn(ctx, t.tuningPeerAdd, "nori-sprout-plus", {
    size: "sm",
    onClick: () => {
      const userId = peerQqInput.value.trim();
      if (!isValidQqId(userId)) {
        ui.toast(t.tuningBadQq, "bad");
        return;
      }
      if (draft.sharedBotPeers.some((r) => r.userId === userId)) {
        ui.toast(t.tuningPeerDuplicate, "bad");
        return;
      }
      const botName = peerBotInput.value.trim().replace(/[\]\r\n\t]+/g, "");
      const markers = splitTokenInput(peerMarkersInput.value);
      if (botName.length > 16 || markers.length > 12) {
        ui.toast(t.peerLimits, "bad");
        return;
      }
      const matchActionPrefix = peerActionCb.checked;
      if (!markers.length && !matchActionPrefix) {
        ui.toast(t.tuningPeerNeedMarker, "bad");
        return;
      }
      draft.sharedBotPeers.push({
        userId,
        ...botName ? { botName } : {},
        markers,
        ...matchActionPrefix ? { matchActionPrefix: true } : {}
      });
      peerQqInput.value = "";
      peerBotInput.value = "";
      peerMarkersInput.value = "";
      peerActionCb.setChecked(false);
      syncUi();
    }
  });
  const peerInputsGrid = ui.h("div", "un-qqm-peer-grid");
  peerInputsGrid.append(
    fieldBox(t.tuningPeerQq, peerQqInput),
    fieldBox(t.tuningPeerBotName, peerBotInput),
    fieldBox(t.tuningPeerMarkers, peerMarkersInput)
  );
  const peerAddRow = ui.h("div", "un-qqm-peer-add-row");
  peerAddRow.append(peerActionCb.el, peerAddBtn);
  peerForm.append(peerInputsGrid, peerAddRow);
  peerBlock.append(peerListEl, peerForm, ui.h("p", "un-qqm-desc", t.tuningPeerNote));
  wakeAdv.body.append(ignoreBlock, peerBlock);
  wakeSheet.body.append(wakeWordsBlock, wakeToggleGrid, wakeAdv.el);
  root.append(wakeSheet.el);
  const proactiveSheet = makeFold("tuning-proactive", t.tuningCardProactive, "nori-mail-folder", t.tuningHotTag, "on", false);
  const proactiveEnabledCb = ui.checkbox(t.proactiveEnabled, {
    checked: draft.proactive.enabled,
    onChange: (checked) => {
      draft.proactive.enabled = checked;
      syncUi();
    }
  });
  const proactiveBody = ui.h("div", "un-qqm-sub-stack");
  const getProactiveWhitelistGroups = () => snap.proactiveWhitelist?.groups ?? snap.groups.filter((g) => g.listening);
  const getProactiveWhitelistFriends = () => snap.proactiveWhitelist?.friends ?? [];
  const effectiveProactiveGroupSet = (cfg) => {
    const wl = getProactiveWhitelistGroups().map((g) => g.id);
    if (cfg.filterMode !== "custom") return new Set(wl);
    const picked = new Set(splitIdInput(cfg.allowGroups));
    return new Set(wl.filter((id) => picked.has(id)));
  };
  const effectiveProactiveUserSet = (cfg) => {
    const wl = getProactiveWhitelistFriends().map((f) => f.id);
    if (cfg.filterMode !== "custom") return new Set(wl);
    const picked = new Set(splitIdInput(cfg.allowUsers));
    return new Set(wl.filter((id) => picked.has(id)));
  };
  const proactiveModeSeg = ui.segmented([
    { value: "all", label: t.proactiveModeAll },
    { value: "custom", label: t.proactiveModeCustom }
  ], {
    value: draft.proactive.filterMode,
    size: "sm",
    onSelect: (v) => {
      const nextMode = v === "custom" ? "custom" : "all";
      if (nextMode === "custom" && draft.proactive.filterMode !== "custom") {
        draft.proactive.allowGroups = getProactiveWhitelistGroups().map((g) => g.id).join(", ");
        draft.proactive.allowUsers = getProactiveWhitelistFriends().map((f) => f.id).join(", ");
      }
      draft.proactive.filterMode = nextMode;
      syncUi();
    }
  });
  proactiveModeSeg.el.setAttribute("aria-label", t.proactiveFilterMode);
  const proactiveModeBlock = ui.h("div", "un-qqm-field-block");
  proactiveModeBlock.append(
    ui.h("div", "un-qqm-field-label", t.proactiveFilterMode),
    proactiveModeSeg.el,
    ui.h("p", "un-qqm-desc", t.proactiveWhitelistHint)
  );
  const proactiveUsersBlock = ui.h("div", "un-qqm-field-block");
  proactiveUsersBlock.append(
    ui.h("div", "un-qqm-field-label", t.proactiveAllowUsers),
    ui.h("p", "un-qqm-desc", t.proactiveAllowUsersHint)
  );
  const proactiveUserCloud = ui.h("div", "un-qqm-check-grid");
  proactiveUsersBlock.append(proactiveUserCloud);
  const proactiveGroupsBlock = ui.h("div", "un-qqm-field-block");
  proactiveGroupsBlock.append(
    ui.h("div", "un-qqm-field-label", t.proactiveAllowGroups),
    ui.h("p", "un-qqm-desc", t.proactiveAllowGroupsHint)
  );
  const proactiveGroupFilter = createGroupFilter(ctx, t, () => renderProactiveLists());
  const proactiveGroupCloud = ui.h("div", "un-qqm-check-grid");
  proactiveGroupsBlock.append(proactiveGroupFilter.bar, proactiveGroupCloud);
  const proactiveAdv = memoFold("proactive", t.tuningAdvProactive);
  const proactiveAllowUnlistedCb = ui.checkbox(t.proactiveAllowUnlisted, {
    checked: draft.proactive.allowUnlisted,
    onChange: (checked) => {
      draft.proactive.allowUnlisted = checked;
      syncUi();
    }
  });
  proactiveAdv.body.append(
    toggleRow(proactiveAllowUnlistedCb, ui.pill(t.proactiveUnlistedWarnTag, "plain")),
    ui.h("p", "un-qqm-desc", t.proactiveAllowUnlistedHint)
  );
  proactiveBody.append(proactiveModeBlock, proactiveUsersBlock, proactiveGroupsBlock, proactiveAdv.el);
  proactiveSheet.body.append(
    ui.h("p", "un-qqm-desc", t.proactiveSectionHint),
    toggleRow(proactiveEnabledCb),
    proactiveBody
  );
  root.append(proactiveSheet.el);
  function renderProactiveLists() {
    const disabled = !draft.proactive.enabled;
    const wlFriends = getProactiveWhitelistFriends();
    const pickedUsers = effectiveProactiveUserSet(draft.proactive);
    const savedUsers = effectiveProactiveUserSet(baseline.proactive);
    if (!wlFriends.length) {
      proactiveUserCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.proactiveUsersEmpty));
    } else {
      const dmListening = snap.proactiveWhitelist?.dmListening !== false;
      replaceChoices(proactiveUserCloud, ...wlFriends.map((f) => {
        const label = ui.h("label", "un-qqm-check");
        const box = ui.h("input");
        box.type = "checkbox";
        box.checked = pickedUsers.has(f.id);
        box.dataset.choice = `dm:${f.id}`;
        box.disabled = disabled;
        box.onchange = () => {
          const nextUsers = new Set(pickedUsers);
          if (box.checked) nextUsers.add(f.id);
          else nextUsers.delete(f.id);
          if (draft.proactive.filterMode !== "custom") {
            draft.proactive.filterMode = "custom";
            draft.proactive.allowGroups = [...effectiveProactiveGroupSet(draft.proactive)].join(", ");
            proactiveModeSeg.setValue("custom");
          }
          draft.proactive.allowUsers = [...nextUsers].join(", ");
          syncUi();
        };
        const display = f.remark && f.nickname && f.remark !== f.nickname ? `${f.remark} (${f.nickname}) \xB7 ${f.id}` : f.name && f.name !== f.id ? `${f.name} \xB7 ${f.id}` : f.id;
        const textEl = ui.h("span", null, display);
        tintChannel(textEl, f.id, "dm");
        label.append(box, textEl);
        if (!dmListening) label.append(ctx.ui.h("small", null, t.proactiveDmNotListening));
        if (savedUsers.has(f.id) !== pickedUsers.has(f.id)) label.append(ctx.ui.h("small", "un-qqm-change", t.pending));
        return label;
      }));
    }
    const wlGroups = getProactiveWhitelistGroups();
    const pickedGroups = effectiveProactiveGroupSet(draft.proactive);
    const savedGroups = effectiveProactiveGroupSet(baseline.proactive);
    if (!wlGroups.length) {
      proactiveGroupFilter.bar.hidden = true;
      proactiveGroupCloud.classList.remove("is-scroll");
      proactiveGroupCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.proactiveGroupsEmpty));
      return;
    }
    const { items, large } = proactiveGroupFilter.apply(wlGroups, pickedGroups);
    proactiveGroupCloud.classList.toggle("is-scroll", large);
    if (!items.length) {
      proactiveGroupCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningGroupNoMatch));
      return;
    }
    replaceChoices(proactiveGroupCloud, ...items.map((g) => groupCheck(ctx, t, g, pickedGroups.has(g.id), savedGroups.has(g.id), () => {
      const nextGroups = new Set(pickedGroups);
      if (nextGroups.has(g.id)) nextGroups.delete(g.id);
      else nextGroups.add(g.id);
      if (draft.proactive.filterMode !== "custom") {
        draft.proactive.filterMode = "custom";
        draft.proactive.allowUsers = [...effectiveProactiveUserSet(draft.proactive)].join(", ");
        proactiveModeSeg.setValue("custom");
      }
      draft.proactive.allowGroups = [...nextGroups].join(", ");
      syncUi();
    }, disabled)));
  }
  const limitsSheet = makeFold("tuning-limits", t.tuningCardLimits, "nori-shield-alert", t.tuningHotTag, "on", true);
  let limitWindows = snap.limitWindows ?? { fetchedAtMs: Date.now(), channels: [] };
  let limitWindowsClientMs = Date.now();
  let selectedQuotaKey = "";
  let quotaRefreshing = false;
  let quotaTickTimer = false;
  let quotaPollTicks = 0;
  let forceCustomPreset = detectLimitPreset(draft.limits) === "custom";
  const presetLabelOf = (p) => p === "quiet" ? t.limitPresetQuiet : p === "daily" ? t.limitPresetDaily : p === "active" ? t.limitPresetActive : t.limitPresetCustom;
  const presetDescOf = (p) => p === "quiet" ? t.limitPresetQuietDesc : p === "daily" ? t.limitPresetDailyDesc : p === "active" ? t.limitPresetActiveDesc : t.limitPresetCustomDesc;
  const quotaCard = ui.h("div", "un-qqm-quota-card");
  const quotaHead = ui.h("div", "un-qqm-quota-head");
  const quotaTitleRow = ui.h("div", "un-qqm-title-group");
  quotaTitleRow.append(svgIcon(doc, "nori-chats", 14, "un-qqm-icon"), ui.h("span", "un-qqm-field-label", t.quotaCardTitle));
  const quotaBadges = ui.h("div", "un-qqm-actions");
  const quotaPresetPill = ui.pill("", "plain");
  const quotaOverridePill = ui.pill(t.quotaOverriddenTag, "on");
  const quotaRefreshBtn = qqmBtn(ctx, t.refreshLog, "nori-petal-refresh", {
    size: "sm",
    iconOnly: true,
    onClick: () => {
      void refreshLimitWindows();
    }
  });
  quotaBadges.append(quotaPresetPill, quotaOverridePill, quotaRefreshBtn);
  quotaHead.append(quotaTitleRow, quotaBadges);
  const quotaChanRow = ui.h("div", "un-qqm-quota-chans");
  const quotaBarTrack = ui.h("div", "un-qqm-progress-track un-qqm-quota-track");
  quotaBarTrack.setAttribute("role", "progressbar");
  quotaBarTrack.setAttribute("aria-valuemin", "0");
  const quotaBarFill = ui.h("div", "un-qqm-progress-fill");
  quotaBarTrack.append(quotaBarFill);
  const quotaHeaderText = ui.h("div", "un-qqm-quota-header un-qqm-tabular");
  const quotaLinesEl = ui.h("div", "un-qqm-quota-lines");
  const quotaNotesEl = ui.h("div", "un-qqm-quota-notes");
  const quotaEmptyEl = ui.h("p", "un-qqm-desc");
  quotaCard.append(quotaHead, quotaChanRow, quotaBarTrack, quotaHeaderText, quotaLinesEl, quotaNotesEl, quotaEmptyEl);
  const limitPresetSeg = ui.segmented([
    { value: "quiet", label: t.limitPresetQuiet },
    { value: "daily", label: t.limitPresetDaily },
    { value: "active", label: t.limitPresetActive },
    { value: "custom", label: t.limitPresetCustom }
  ], {
    value: forceCustomPreset ? "custom" : detectLimitPreset(draft.limits),
    size: "sm",
    onSelect: (v) => {
      if (v === "custom") {
        forceCustomPreset = true;
        limitsAdv.el.open = true;
        syncUi();
        return;
      }
      const preset = v;
      forceCustomPreset = false;
      draft.limits = applyLimitPresetToLimits(draft.limits, preset);
      hydrateLimitInputs(false);
      syncUi();
    }
  });
  const limitPresetDesc = ui.h("p", "un-qqm-preview-line");
  const limitPresetBlock = ui.h("div", "un-qqm-field-block");
  limitPresetBlock.append(limitPresetSeg.el, limitPresetDesc);
  const limitsAdv = memoFold("limits", t.tuningAdvLimits);
  if (forceCustomPreset) limitsAdv.el.open = true;
  const limitInputs = {};
  const makeLimitInput = (key, extraError) => {
    const [, min, max] = LIMIT_RANGES[key];
    const el = numInput(draft.limits[key], min, max, (v) => {
      draft.limits[key] = v;
      forceCustomPreset = detectLimitPreset(draft.limits) === "custom";
      syncUi();
    }, extraError);
    limitInputs[key] = el;
    return el;
  };
  for (const key of ["maxSendsPer5Minutes", "maxGroupPer10Minutes", "repeatSec", "maxPer180Sec", "maxPer40Minutes", "minIntervalSec", "maxQuickFollows", "backoffBaseSec", "backoffMaxSec", "resetQuietMinutes", "maxDaily", "resetHour", "maxGlobalPer5Sec", "maxGlobalPerMinute"]) {
    if (key === "backoffMaxSec") {
      makeLimitInput(key, (n) => n < draft.limits.backoffBaseSec ? t.tuningBadBackoffOrder : "");
    } else {
      makeLimitInput(key);
    }
  }
  const muteOnConflictCb = ui.checkbox(t.muteOnConflict, {
    checked: draft.limits.muteOnConflict,
    onChange: (checked) => {
      draft.limits.muteOnConflict = checked;
      syncUi();
    }
  });
  const pauseAfterErrorCb = ui.checkbox(t.pauseAfterError, {
    checked: draft.limits.pauseAfterError,
    onChange: (checked) => {
      draft.limits.pauseAfterError = checked;
      syncUi();
    }
  });
  const makeLimitSec = (title, note, nodes) => {
    const sec = ui.h("div", "un-qqm-limit-sec");
    sec.append(ui.h("div", "un-qqm-field-label", title));
    if (note) sec.append(ui.h("p", "un-qqm-desc", note));
    for (const n of nodes) sec.append(n);
    return sec;
  };
  const sendGrid = ui.h("div", "un-qqm-form-grid");
  sendGrid.append(fieldBox(t.maxSendsPer5Minutes, limitInputs.maxSendsPer5Minutes));
  const grpWakeGrid = ui.h("div", "un-qqm-form-grid");
  grpWakeGrid.append(
    fieldBox(t.maxGroupPer10Minutes, limitInputs.maxGroupPer10Minutes),
    fieldBox(t.repeatSec, limitInputs.repeatSec)
  );
  const personGrid = ui.h("div", "un-qqm-form-grid");
  personGrid.append(
    fieldBox(t.minIntervalSec, limitInputs.minIntervalSec),
    fieldBox(t.maxQuickFollows, limitInputs.maxQuickFollows),
    fieldBox(t.maxPer180Sec, limitInputs.maxPer180Sec),
    fieldBox(t.maxPer40Minutes, limitInputs.maxPer40Minutes),
    fieldBox(t.backoffBaseSec, limitInputs.backoffBaseSec),
    fieldBox(t.backoffMaxSec, limitInputs.backoffMaxSec),
    fieldBox(t.resetQuietMinutes, limitInputs.resetQuietMinutes),
    fieldBox(t.maxDaily, limitInputs.maxDaily),
    fieldBox(t.resetHour, limitInputs.resetHour)
  );
  const globalGrid = ui.h("div", "un-qqm-form-grid");
  globalGrid.append(
    fieldBox(t.maxGlobalPer5Sec, limitInputs.maxGlobalPer5Sec),
    fieldBox(t.maxGlobalPerMinute, limitInputs.maxGlobalPerMinute)
  );
  const globalGuards = ui.h("div", "un-qqm-toggle-grid");
  globalGuards.append(toggleRow(muteOnConflictCb), toggleRow(pauseAfterErrorCb));
  limitsAdv.body.append(
    makeLimitSec(t.limitSecSendTitle, t.limitSecSendNote, [sendGrid]),
    makeLimitSec(t.limitSecGroupTitle, t.limitSecGroupNote, [grpWakeGrid]),
    makeLimitSec(t.limitSecPersonTitle, void 0, [personGrid]),
    makeLimitSec(t.limitSecGlobalTitle, void 0, [globalGrid, globalGuards])
  );
  const overrideBlock = ui.h("div", "un-qqm-field-block un-qqm-peer-block");
  overrideBlock.append(
    ui.h("div", "un-qqm-field-label", t.groupOverrideTitle),
    ui.h("p", "un-qqm-desc", t.groupOverrideDesc)
  );
  const overrideListEl = ui.h("div", "un-qqm-override-list");
  const overrideGlobalHint = ui.h("p", "un-qqm-compat-note");
  const overrideAddBar = ui.h("div", "un-qqm-override-add");
  const overrideGroupSelect = doc.createElement("select");
  overrideGroupSelect.className = "field";
  overrideGroupSelect.setAttribute("aria-label", t.groupOverrideSelectGroup);
  const overrideManualInput = ui.input({ placeholder: t.groupOverrideManualPlaceholder, cls: "mono" });
  overrideManualInput.setAttribute("aria-label", t.groupOverrideManualPlaceholder);
  const overridePresetSelect = doc.createElement("select");
  overridePresetSelect.className = "field";
  overridePresetSelect.setAttribute("aria-label", t.tuningPresetsLabel);
  for (const [val, label] of [
    ["quiet", t.limitPresetQuiet],
    ["active", t.limitPresetActive],
    ["daily", t.limitPresetDaily],
    ["custom", t.limitPresetCustom]
  ]) {
    const opt = doc.createElement("option");
    opt.value = val;
    opt.textContent = label;
    overridePresetSelect.append(opt);
  }
  overrideGroupSelect.addEventListener("change", () => {
    overrideManualInput.hidden = overrideGroupSelect.value !== "__manual__";
    if (!overrideManualInput.hidden) overrideManualInput.focus();
  }, { signal });
  const overrideAddBtn = qqmBtn(ctx, t.groupOverrideAdd, "nori-sprout-plus", {
    size: "sm",
    onClick: () => {
      const targetId = overrideGroupSelect.value === "__manual__" ? overrideManualInput.value.trim() : overrideGroupSelect.value.trim();
      if (!isValidQqId(targetId)) {
        ui.toast(t.tuningBadQq, "bad");
        overrideManualInput.hidden = false;
        overrideManualInput.focus();
        return;
      }
      if (draft.groupLimits[targetId]) {
        overridePresetSelect.focus();
        return;
      }
      const preset = overridePresetSelect.value;
      draft.groupLimits[targetId] = preset === "custom" ? {
        preset: "custom",
        maxSendsPer5Minutes: draft.limits.maxSendsPer5Minutes,
        maxGroupPer10Minutes: draft.limits.maxGroupPer10Minutes,
        maxPer180Sec: draft.limits.maxPer180Sec,
        minIntervalSec: draft.limits.minIntervalSec
      } : { preset };
      overrideManualInput.value = "";
      renderGroupOverrides();
      syncUi();
    }
  });
  overrideAddBar.append(overrideGroupSelect, overrideManualInput, overridePresetSelect, overrideAddBtn);
  overrideBlock.append(overrideListEl, overrideGlobalHint, overrideAddBar);
  limitsSheet.body.append(quotaCard, limitPresetBlock, limitsAdv.el, overrideBlock);
  root.append(limitsSheet.el);
  const splitSheet = makeFold("tuning-split", t.tuningCardSplit, "nori-chats", t.tuningHotTag, "on", false);
  const splitIntro = ui.h("p", "un-qqm-desc", t.splitSectionHint);
  const splitConflictBanner = ui.h("p", "un-qqm-compat-banner", t.splitSharedConflictWarn);
  splitConflictBanner.setAttribute("role", "note");
  const splitSigNotice = ui.h("p", "un-qqm-compat-note", t.splitSignatureNotice);
  const splitEnabledCb = ui.checkbox(t.splitEnabled, {
    checked: draft.split.enabled,
    onChange: (checked) => {
      draft.split.enabled = checked;
      syncUi();
    }
  });
  const splitAllowSharedCb = ui.checkbox(t.splitAllowShared, {
    checked: draft.split.allowInSharedAccount,
    onChange: (checked) => {
      draft.split.allowInSharedAccount = checked;
      syncUi();
    }
  });
  const splitAllowSharedNeedPill = ui.pill(t.splitAllowSharedNeedPill, "plain");
  const splitToggleGrid = ui.h("div", "un-qqm-toggle-grid");
  splitToggleGrid.append(
    toggleRow(splitEnabledCb),
    toggleRow(splitAllowSharedCb, splitAllowSharedNeedPill)
  );
  const splitPaceSeg = ui.segmented([
    { value: "none", label: t.splitPaceNone },
    { value: "fast", label: t.splitPaceFast },
    { value: "normal", label: t.splitPaceNormal },
    { value: "slow", label: t.splitPaceSlow }
  ], {
    value: draft.split.pace,
    size: "sm",
    onSelect: (v) => {
      draft.split.pace = v === "none" || v === "fast" || v === "slow" ? v : "normal";
      syncUi();
    }
  });
  const splitPaceBlock = ui.h("div", "un-qqm-field-block");
  splitPaceBlock.append(ui.h("div", "un-qqm-field-label", t.splitPace), splitPaceSeg.el, ui.h("p", "un-qqm-desc", t.splitPaceHint));
  const splitMaxPartsInput = numInput(draft.split.maxParts, 2, 6, (v) => {
    draft.split.maxParts = v;
    syncUi();
  });
  const splitMaxTotalSecInput = numInput(draft.split.maxTotalSec, 0, 30, (v) => {
    draft.split.maxTotalSec = v;
    syncUi();
  });
  const splitGrid = ui.h("div", "un-qqm-form-grid");
  splitGrid.append(
    fieldBox(t.splitMaxParts, splitMaxPartsInput),
    fieldBox(t.splitMaxTotalSec, splitMaxTotalSecInput)
  );
  const splitRuleHint = ui.h("p", "un-qqm-desc", t.splitRuleHint);
  const splitBody = ui.h("div", "un-qqm-sub-stack");
  splitBody.append(splitPaceBlock, splitGrid, splitRuleHint);
  splitSheet.body.append(splitIntro, splitConflictBanner, splitSigNotice, splitToggleGrid, splitBody);
  root.append(splitSheet.el);
  const ambSheet = makeFold("tuning-ambient", t.tuningCardAmbient, "nori-chats", t.tuningHotTag, "on", false);
  const ambUnsupportedPill = ui.pill(t.standardUnsupportedShort, "plain");
  ambSheet.el.querySelector("summary > h3")?.append(ambUnsupportedPill);
  const ambEnabledCb = ui.checkbox(t.ambientEnabled, {
    checked: draft.ambient.enabled,
    onChange: (checked) => {
      draft.ambient.enabled = checked;
      syncUi();
    }
  });
  const ambGroupsBlock = ui.h("div", "un-qqm-field-block");
  ambGroupsBlock.append(ui.h("div", "un-qqm-field-label", t.ambientGroups));
  const ambGroupFilter = createGroupFilter(ctx, t, () => renderAmbientGroups());
  const ambGroupCloud = ui.h("div", "un-qqm-group-pick");
  ambGroupsBlock.append(ambGroupFilter.bar, ambGroupCloud);
  const ambAdv = memoFold("ambient", t.tuningAdvAmbient);
  const ambKwBlock = ui.h("div", "un-qqm-field-block");
  ambKwBlock.append(ui.h("div", "un-qqm-field-label", t.ambientKeywords));
  const ambKwEditor = createChipEditor(ctx, {
    onPendingChange: syncUi,
    initial: splitTokenInput(draft.ambient.keywords),
    placeholder: t.tuningAmbientKeywordsPlaceholder,
    addLabel: t.stickersAddTag,
    removePrefix: t.removeItem,
    onChange: (vals) => {
      draft.ambient.keywords = vals.join(", ");
      syncUi();
    }
  });
  ambKwBlock.append(ambKwEditor.el);
  const ambGrid = ui.h("div", "un-qqm-form-grid");
  const ambHoursInput = ui.input({
    value: draft.ambient.hours,
    placeholder: "10:00-23:00",
    cls: "mono",
    onInput: () => {
      draft.ambient.hours = ambHoursInput.value.trim();
      syncUi();
    }
  });
  const ambCooldownInput = numInput(draft.ambient.cooldownMin, 5, 720, (v) => {
    draft.ambient.cooldownMin = v;
    syncUi();
  });
  const ambMaxDayInput = numInput(draft.ambient.maxPerDay, 1, 50, (v) => {
    draft.ambient.maxPerDay = v;
    syncUi();
  });
  const ambSpeakersInput = numInput(draft.ambient.minSpeakers, 2, 10, (v) => {
    draft.ambient.minSpeakers = v;
    syncUi();
  });
  const ambMessagesInput = numInput(draft.ambient.minMessages, 3, 30, (v) => {
    draft.ambient.minMessages = v;
    syncUi();
  });
  const ambChanceInput = numInput(draft.ambient.fallbackChance, 0, 100, (v) => {
    draft.ambient.fallbackChance = v;
    syncUi();
  });
  const ambOwnerQuietInput = numInput(draft.ambient.ownerQuietSec, 0, 3600, (v) => {
    draft.ambient.ownerQuietSec = v;
    syncUi();
  });
  const ambSilentCdInput = numInput(draft.ambient.silentCooldownMin, 1, 120, (v) => {
    draft.ambient.silentCooldownMin = v;
    syncUi();
  });
  ambGrid.append(
    fieldBox(t.ambientHours, ambHoursInput),
    fieldBox(t.ambientCooldownMin, ambCooldownInput),
    fieldBox(t.ambientMaxPerDay, ambMaxDayInput),
    fieldBox(t.ambientMinSpeakers, ambSpeakersInput),
    fieldBox(t.ambientMinMessages, ambMessagesInput),
    fieldBox(t.ambientFallbackChance, ambChanceInput),
    fieldBox(t.ambientOwnerQuietSec, ambOwnerQuietInput),
    fieldBox(t.ambientSilentCooldownMin, ambSilentCdInput)
  );
  ambAdv.body.append(ambKwBlock, ambGrid);
  const ambStdNote = ui.h("p", "un-qqm-compat-note", t.tuningAmbientStandardNote);
  const ambBody = ui.h("div", "un-qqm-sub-stack");
  ambBody.append(ambGroupsBlock, ambAdv.el);
  const ambControlsWrap = ui.h("div", "un-qqm-sub-stack");
  ambControlsWrap.append(toggleRow(ambEnabledCb), ambBody);
  ambSheet.body.append(ambStdNote, ambControlsWrap);
  root.append(ambSheet.el);
  const mediaSheet = makeFold("tuning-media", t.tuningCardMedia, "nori-eye", t.tuningMixedTag, "plain", false);
  const mediaToggleGrid = ui.h("div", "un-qqm-toggle-grid");
  const mediaCb = ui.checkbox(t.media, {
    checked: draft.media.enabled,
    onChange: (checked) => {
      draft.media.enabled = checked;
      syncUi();
    }
  });
  const backfillCb = ui.checkbox(t.backfill, {
    checked: draft.backfill,
    onChange: (checked) => {
      draft.backfill = checked;
      syncUi();
    }
  });
  mediaToggleGrid.append(toggleRow(mediaCb), toggleRow(backfillCb));
  const mediaAdv = memoFold("media", t.tuningAdvMedia);
  const coldDivider = ui.h("div", "un-qqm-cold-head");
  coldDivider.append(ui.h("span", "un-qqm-field-label", t.prompt), ui.pill(t.tuningColdTag, "plain"));
  const sharedCb = ui.checkbox(t.shared, {
    checked: draft.sharedAccount.enabled,
    onChange: (checked) => {
      draft.sharedAccount.enabled = checked;
      syncUi();
    }
  });
  const sceneGrid = ui.h("div", "un-qqm-form-grid");
  const maxLinesInput = numInput(draft.scene.maxLines, 10, 100, (v) => {
    draft.scene.maxLines = v;
    syncUi();
  });
  const maxTokensInput = numInput(draft.scene.maxTokens, 800, 12e3, (v) => {
    draft.scene.maxTokens = v;
    syncUi();
  });
  const maxAgeInput = numInput(draft.scene.maxAgeHours, 1, 24, (v) => {
    draft.scene.maxAgeHours = v;
    syncUi();
  });
  const sharedLabelInput = ui.input({
    value: draft.sharedAccount.label,
    placeholder: t.sharedLabel,
    onInput: () => {
      draft.sharedAccount.label = sharedLabelInput.value;
      syncUi();
    }
  });
  sceneGrid.append(
    fieldBox(t.sceneMaxLines, maxLinesInput),
    fieldBox(t.sceneMaxTokens, maxTokensInput),
    fieldBox(t.sceneMaxAgeHours, maxAgeInput),
    fieldBox(t.sharedLabel, sharedLabelInput)
  );
  const stdDeliverySeg = ui.segmented([
    { value: "incremental", label: t.sceneStandardIncremental },
    { value: "compact", label: t.sceneStandardCompact }
  ], {
    value: draft.scene.standardMode === "compact" ? "compact" : "incremental",
    size: "sm",
    onSelect: (v) => {
      draft.scene.standardMode = v === "compact" ? "compact" : "incremental";
      syncUi();
    }
  });
  const stdDeliveryBlock = ui.h("div", "un-qqm-field-block");
  stdDeliveryBlock.append(
    ui.h("div", "un-qqm-field-label", t.sceneStandardMode),
    stdDeliverySeg.el
  );
  mediaAdv.body.append(stdDeliveryBlock, coldDivider, toggleRow(sharedCb), sceneGrid);
  mediaSheet.body.append(mediaToggleGrid, mediaAdv.el);
  root.append(mediaSheet.el);
  const archSheet = makeFold("tuning-archive", t.tuningCardArchive, "nori-mail-folder", t.tuningHotTag, "on", false);
  const archToggleGrid = ui.h("div", "un-qqm-toggle-grid");
  const archEnabledCb = ui.checkbox(t.archiveEnabled, {
    checked: draft.archive.enabled,
    onChange: (checked) => {
      draft.archive.enabled = checked;
      syncUi();
    }
  });
  const digestEnabledCb = ui.checkbox(t.digestEnabled, {
    checked: draft.digest.enabled,
    onChange: (checked) => {
      draft.digest.enabled = checked;
      syncUi();
    }
  });
  function digestProblem(reason = snap.digestBlocker) {
    if (snap.mode === "standard") return [t.standardUnsupportedShort, t.tuningDigestUnsupported];
    if (reason === "archive") return [t.digestAccessShort, t.digestArchiveBlock];
    if (reason === "sync") return [t.digestSyncShort, t.digestSyncBlock];
    if (reason === "capability") return [t.digestCapabilityShort, t.digestCapabilityBlock];
    return [t.digestTasksShort, t.digestTasksBlock];
  }
  const digestUnsupportedPill = ui.pill(digestProblem()[0], "plain");
  archToggleGrid.append(toggleRow(archEnabledCb), toggleRow(digestEnabledCb, digestUnsupportedPill));
  const digestGroupsBlock = ui.h("div", "un-qqm-field-block");
  digestGroupsBlock.append(ui.h("div", "un-qqm-field-label", t.digestGroups));
  const digestGroupFilter = createGroupFilter(ctx, t, () => renderDigestGroups());
  const digestGroupList = ui.h("div", "un-qqm-digest-list");
  digestGroupsBlock.append(ui.h("p", "un-qqm-desc", t.digestOnce), digestGroupFilter.bar, digestGroupList);
  const archAdv = memoFold("archive", t.tuningAdvArchive);
  const archParamGrid = ui.h("div", "un-qqm-form-grid");
  const archDaysInput = numInput(draft.archive.retentionDays, 1, 14, (v) => {
    draft.archive.retentionDays = v;
    syncUi();
  });
  const digestBatchInput = numInput(draft.digest.batchMessages, 30, 300, (v) => {
    draft.digest.batchMessages = v;
    syncUi();
  });
  const digestIntervalInput = numInput(draft.digest.intervalMin, 30, 720, (v) => {
    draft.digest.intervalMin = v;
    syncUi();
  });
  const digestMaxDayInput = numInput(draft.digest.maxPerDay, 1, 24, (v) => {
    draft.digest.maxPerDay = v;
    syncUi();
  });
  const digestMaxGlobalDayInput = numInput(draft.digest.maxGlobalPerDay, 1, 100, (v) => {
    draft.digest.maxGlobalPerDay = v;
    syncUi();
  });
  archParamGrid.append(
    fieldBox(t.archiveRetentionDays, archDaysInput),
    fieldBox(t.digestBatchMessages, digestBatchInput),
    fieldBox(t.digestIntervalMin, digestIntervalInput),
    fieldBox(t.digestMaxPerDay, digestMaxDayInput),
    fieldBox(t.digestMaxGlobalPerDay, digestMaxGlobalDayInput)
  );
  archAdv.body.append(archParamGrid);
  const digestUnsupportedNote = ui.h("p", "un-qqm-compat-note", t.tuningDigestUnsupported);
  const digestBody = ui.h("div", "un-qqm-sub-stack");
  digestBody.append(digestGroupsBlock, archAdv.el);
  archSheet.body.append(digestUnsupportedNote, archToggleGrid, digestBody);
  root.append(archSheet.el);
  const sigSheet = makeFold("tuning-signature", t.tuningCardSignature, "nori-pencil", t.tuningHotTag, "on", false);
  const sigPreview = ui.h("p", "un-qqm-preview-line");
  const sigEnabledCb = ui.checkbox(t.signatureEnabled, {
    checked: draft.signature.enabled,
    onChange: (checked) => {
      draft.signature.enabled = checked;
      syncUi();
    }
  });
  const sigPosSeg = ui.segmented([
    { value: "prefix", label: t.tuningSigPosPrefix },
    { value: "suffix", label: t.tuningSigPosSuffix }
  ], {
    value: draft.signature.position,
    size: "sm",
    onSelect: (v) => {
      draft.signature.position = v === "prefix" ? "prefix" : "suffix";
      syncUi();
    }
  });
  const sigTextInput = ui.textarea({
    rows: 2,
    value: draft.signature.text,
    placeholder: t.tuningSigPlaceholderStatic,
    onInput: () => {
      draft.signature.text = sigTextInput.value;
      syncUi();
    }
  });
  const sigCoreRow = ui.h("div", "un-qqm-sig-core");
  sigCoreRow.append(fieldBox(t.signaturePosition, sigPosSeg.el), fieldBox(t.signatureText, sigTextInput));
  const sigAdv = memoFold("signature", t.tuningAdvSignature);
  const sigModeSeg = ui.segmented([
    { value: "static", label: t.tuningSigModeStatic },
    { value: "random", label: t.tuningSigModeRandom },
    { value: "template", label: t.tuningSigModeTemplate }
  ], {
    value: draft.signature.mode,
    size: "sm",
    onSelect: (v) => {
      draft.signature.mode = v === "random" || v === "template" ? v : "static";
      syncUi();
    }
  });
  const sigSepSeg = ui.segmented([
    { value: "none", label: t.tuningSigSepNone },
    { value: "space", label: t.tuningSigSepSpace },
    { value: "newline", label: t.tuningSigSepNewline }
  ], {
    value: draft.signature.separator,
    size: "sm",
    onSelect: (v) => {
      draft.signature.separator = v === "space" || v === "newline" ? v : "none";
      syncUi();
    }
  });
  const sigDmCb = ui.checkbox(t.signatureApplyToDm, {
    checked: draft.signature.applyToDm,
    onChange: (checked) => {
      draft.signature.applyToDm = checked;
      syncUi();
    }
  });
  const sigAdvGrid = ui.h("div", "un-qqm-form-grid-2");
  sigAdvGrid.append(
    fieldBox(t.signatureMode, sigModeSeg.el),
    fieldBox(t.signatureSeparator, sigSepSeg.el)
  );
  const sigTemplateHelp = ui.h("p", "un-qqm-desc", t.tuningSigTemplateHelp);
  const sigRemoteInput = ui.input({
    value: draft.signature.remoteUrl,
    placeholder: t.tuningSigRemotePlaceholder,
    cls: "mono",
    onInput: () => {
      draft.signature.remoteUrl = sigRemoteInput.value;
      syncUi();
    }
  });
  sigAdv.body.append(
    sigAdvGrid,
    toggleRow(sigDmCb),
    sigTemplateHelp,
    fieldBox(t.signatureRemoteUrl, sigRemoteInput),
    ui.h("p", "un-qqm-desc", t.tuningSigRemoteNote)
  );
  const sigBody = ui.h("div", "un-qqm-sub-stack");
  sigBody.append(sigCoreRow, sigAdv.el);
  sigSheet.body.append(sigPreview, toggleRow(sigEnabledCb), sigBody);
  root.append(sigSheet.el);
  const noticesSheet = makeFold("tuning-notices", t.tuningCardNotices, "nori-heart-chat", t.tuningHotTag, "on", false);
  const modeOptsFor = () => [
    { value: "off", label: t.noticeModeOff },
    { value: "fixed", label: t.noticeModeFixed },
    { value: "llm", label: t.noticeModeLlm }
  ];
  const pokeBlock = ui.h("div", "un-qqm-sub-stack");
  const pokeModeSeg = ui.segmented(modeOptsFor(), {
    value: draft.poke.mode,
    size: "sm",
    onSelect: (v) => {
      draft.poke.mode = v === "fixed" || v === "llm" ? v : "off";
      syncUi();
    }
  });
  pokeModeSeg.el.setAttribute("aria-label", t.pokeTitle);
  const pokeModeBlock = ui.h("div", "un-qqm-field-block");
  pokeModeBlock.append(ui.h("div", "un-qqm-field-label", t.pokeTitle), pokeModeSeg.el);
  const pokeFixedInput = ui.textarea({
    rows: 2,
    value: draft.poke.fixedReplies,
    placeholder: t.pokeFixedRepliesHint,
    onInput: () => {
      draft.poke.fixedReplies = pokeFixedInput.value;
      syncUi();
    }
  });
  const pokeLlmInput = ui.textarea({
    rows: 2,
    value: draft.poke.llmPrompt,
    placeholder: t.pokeLlmPromptHint,
    onInput: () => {
      draft.poke.llmPrompt = pokeLlmInput.value;
      syncUi();
    }
  });
  const pokeIncludeCtxCb = ui.checkbox(t.pokeIncludeContext, {
    checked: draft.poke.includeContext,
    onChange: (checked) => {
      draft.poke.includeContext = checked;
      syncUi();
    }
  });
  const pokeAllowDmCb = ui.checkbox(t.pokeAllowDm, {
    checked: draft.poke.allowDm,
    onChange: (checked) => {
      draft.poke.allowDm = checked;
      syncUi();
    }
  });
  const pokeCooldownInput = numInput(draft.poke.cooldownSec, 0, 600, (v) => {
    draft.poke.cooldownSec = v;
    syncUi();
  });
  const pokeFixedBox = fieldBox(t.pokeFixedReplies, pokeFixedInput);
  const pokeLlmBox = fieldBox(t.pokeLlmPrompt, pokeLlmInput);
  const pokeAllowDmRow = toggleRow(pokeAllowDmCb);
  const pokeIncludeCtxRow = toggleRow(pokeIncludeCtxCb);
  const pokeOptRow = ui.h("div", "un-qqm-toggle-grid");
  pokeOptRow.append(pokeAllowDmRow, pokeIncludeCtxRow);
  const pokeCdBox = fieldBox(t.pokeCooldownSec, pokeCooldownInput);
  const pokeDetails = ui.h("div", "un-qqm-sub-stack");
  pokeDetails.append(pokeFixedBox, pokeLlmBox, pokeOptRow, pokeCdBox);
  pokeBlock.append(pokeModeBlock, pokeDetails);
  const welcomeBlock = ui.h("div", "un-qqm-sub-stack un-qqm-peer-block");
  const welcomeModeSeg = ui.segmented(modeOptsFor(), {
    value: draft.welcome.mode,
    size: "sm",
    onSelect: (v) => {
      draft.welcome.mode = v === "fixed" || v === "llm" ? v : "off";
      syncUi();
    }
  });
  welcomeModeSeg.el.setAttribute("aria-label", t.welcomeTitle);
  const welcomeModeBlock = ui.h("div", "un-qqm-field-block");
  welcomeModeBlock.append(ui.h("div", "un-qqm-field-label", t.welcomeTitle), welcomeModeSeg.el);
  const welcomeGroupsInput = ui.input({
    value: draft.welcome.groups,
    cls: "mono",
    placeholder: t.welcomeAllListening,
    onInput: () => {
      draft.welcome.groups = welcomeGroupsInput.value.trim();
      syncUi();
    }
  });
  const welcomeFixedInput = ui.textarea({
    rows: 2,
    value: draft.welcome.fixedReplies,
    placeholder: t.welcomeFixedRepliesHint,
    onInput: () => {
      draft.welcome.fixedReplies = welcomeFixedInput.value;
      syncUi();
    }
  });
  const welcomeLlmInput = ui.textarea({
    rows: 2,
    value: draft.welcome.llmPrompt,
    placeholder: t.welcomeLlmPromptHint,
    onInput: () => {
      draft.welcome.llmPrompt = welcomeLlmInput.value;
      syncUi();
    }
  });
  const welcomeIncludeCtxCb = ui.checkbox(t.welcomeIncludeContext, {
    checked: draft.welcome.includeContext,
    onChange: (checked) => {
      draft.welcome.includeContext = checked;
      syncUi();
    }
  });
  const welcomeMentionCb = ui.checkbox(t.welcomeMentionNewMember, {
    checked: draft.welcome.mentionNewMember,
    onChange: (checked) => {
      draft.welcome.mentionNewMember = checked;
      syncUi();
    }
  });
  const welcomeCooldownInput = numInput(draft.welcome.cooldownSec, 0, 600, (v) => {
    draft.welcome.cooldownSec = v;
    syncUi();
  });
  const welcomeGroupsBox = fieldBox(t.welcomeGroups, welcomeGroupsInput);
  const welcomeFixedBox = fieldBox(t.welcomeFixedReplies, welcomeFixedInput);
  const welcomeLlmBox = fieldBox(t.welcomeLlmPrompt, welcomeLlmInput);
  const welcomeMentionRow = toggleRow(welcomeMentionCb);
  const welcomeIncludeCtxRow = toggleRow(welcomeIncludeCtxCb);
  const welcomeOptRow = ui.h("div", "un-qqm-toggle-grid");
  welcomeOptRow.append(welcomeMentionRow, welcomeIncludeCtxRow);
  const welcomeCdBox = fieldBox(t.welcomeCooldownSec, welcomeCooldownInput);
  const welcomeDetails = ui.h("div", "un-qqm-sub-stack");
  welcomeDetails.append(welcomeGroupsBox, welcomeFixedBox, welcomeLlmBox, welcomeOptRow, welcomeCdBox);
  welcomeBlock.append(welcomeModeBlock, welcomeDetails);
  noticesSheet.body.append(ui.h("p", "un-qqm-desc", t.noticesSectionHint), pokeBlock, welcomeBlock);
  root.append(noticesSheet.el);
  const saveBar = ui.h("section", "un-qqm-card un-qqm-savebar");
  const saveStatus = ui.h("span", "un-qqm-save-status");
  saveStatus.setAttribute("role", "status");
  const saveBtns = ui.h("div", "un-qqm-actions");
  const discardBtn = qqmBtn(ctx, t.tuningDiscard, void 0, {
    size: "sm",
    onClick: () => {
      draft = cloneCfg(baseline);
      for (const input of peerInputs) input.value = "";
      peerActionCb.setChecked(false);
      saveReport = "";
      hydrateControlsFromDraft();
      syncUi();
    }
  });
  const saveOnlyBtn = qqmBtn(ctx, t.tuningSaveOnly, "nori-bloom-check", {
    size: "sm",
    onClick: () => {
      void submitSave(false);
    }
  });
  const savePrimaryBtn = qqmBtn(ctx, t.tuningSaveHot, "nori-bloom-check", {
    variant: "primary",
    size: "sm",
    onClick: () => {
      const { hasCold } = computeDiff();
      void submitSave((hasCold || pendingRestart.size > 0) && snap.enabled);
    }
  });
  saveBtns.append(discardBtn, saveOnlyBtn, savePrimaryBtn);
  saveBar.append(saveStatus, saveBtns);
  root.append(saveBar);
  ctx.root.append(root);
  const thresholds = {
    daily: {
      hours: "10:00-23:00",
      cooldownMin: 45,
      maxPerDay: 4,
      minSpeakers: 3,
      minMessages: 6,
      fallbackChance: 12,
      ownerQuietSec: 120,
      silentCooldownMin: 10
    },
    test: {
      hours: "09:00-23:59",
      cooldownMin: 5,
      maxPerDay: 20,
      minSpeakers: 2,
      minMessages: 4,
      fallbackChance: 35,
      ownerQuietSec: 60,
      silentCooldownMin: 3
    }
  };
  let previewing = false;
  async function applyPreset(kind, label, tip) {
    if (saving || previewing || signal.aborted || snap.mode === "standard") return;
    const values = kind === "quiet" ? null : thresholds[kind];
    const body = [tip, values && fillTemplate(t.tuningPresetPreview, values), t.tuningPresetDraft].filter(Boolean).join(" ");
    previewing = true;
    try {
      if (!await confirmChange(ctx, { title: label, body }) || signal.aborted || saving) return;
    } finally {
      previewing = false;
    }
    if (kind !== "daily") draft.ambient.enabled = kind === "test";
    ambEnabledCb.setChecked(draft.ambient.enabled);
    if (values) {
      draft.media.enabled = true;
      mediaCb.setChecked(true);
      Object.assign(draft.ambient, values);
      hydrateThresholds(false);
    }
    syncUi();
    ui.toast(fillTemplate(t.tuningPresetApplied, { name: label }));
  }
  function renderAmbientGroups() {
    const picked = new Set(splitIdInput(draft.ambient.groups));
    if (!snap.groups.length) {
      ambGroupFilter.bar.hidden = true;
      ambGroupCloud.classList.remove("is-scroll");
      ambGroupCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningAmbientGroupsEmpty));
      return;
    }
    const { items, large } = ambGroupFilter.apply(snap.groups, picked);
    ambGroupCloud.classList.toggle("is-scroll", large);
    if (!items.length) {
      ambGroupCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningGroupNoMatch));
      return;
    }
    const saved = new Set(splitIdInput(baseline.ambient.groups));
    const ambUnsupported = snap.mode === "standard" || snap.online && snap.ambientSupported === false;
    replaceChoices(ambGroupCloud, ...items.map((g) => groupCheck(ctx, t, g, picked.has(g.id), saved.has(g.id), () => {
      const next = new Set(splitIdInput(draft.ambient.groups));
      if (next.has(g.id)) next.delete(g.id);
      else next.add(g.id);
      draft.ambient.groups = [...next].join(", ");
      syncUi();
    }, ambUnsupported)));
  }
  let digestingGroup = snap.digestingGroup ?? "";
  let digestUnknown = false;
  const digestResult = /* @__PURE__ */ new Map();
  let digestPollScheduled = false;
  function ensureDigestPoll() {
    if (!digestingGroup || digestPollScheduled || signal.aborted) return;
    digestPollScheduled = true;
    ctx.timeout(() => {
      void pollDigestStatus();
    }, 1500);
  }
  async function pollDigestStatus() {
    digestPollScheduled = false;
    if (signal.aborted) return;
    try {
      const st = await ctx.invoke("digestStatus", []);
      if (signal.aborted) return;
      if (st.archiveStats) snap.archiveStats = st.archiveStats;
      digestUnknown = false;
      digestingGroup = st.digestingGroup || "";
      syncUi();
      if (digestingGroup) ensureDigestPoll();
    } catch {
      if (digestingGroup && !signal.aborted) {
        digestUnknown = true;
        renderDigestGroups();
        ensureDigestPoll();
      }
    }
  }
  async function triggerDigestNow(groupId) {
    if (digestingGroup || signal.aborted) return;
    digestingGroup = groupId;
    digestResult.delete(groupId);
    renderDigestGroups();
    try {
      const res = await ctx.invoke("digestNow", [groupId]);
      if (signal.aborted) return;
      if (res.archiveStats) snap.archiveStats = res.archiveStats;
      if (res.ok) {
        const hasPartner = (res.addedPartner ?? 0) > 0;
        const msg = hasPartner ? fillTemplate(t.tuningDigestDonePartner, {
          group: groupId,
          members: res.addedMembers ?? 0,
          glossary: res.addedGlossary ?? 0,
          partner: res.addedPartner ?? 0
        }) : fillTemplate(t.tuningDigestDone, {
          group: groupId,
          members: res.addedMembers ?? 0,
          glossary: res.addedGlossary ?? 0
        });
        digestResult.set(groupId, msg);
        ui.toast(res.model ? `${msg} (${res.model})` : msg);
      } else if (res.reason === "busy") {
        ui.toast(t.tuningDigestBusy);
        digestingGroup = res.digestingGroup || "";
        if (digestingGroup) ensureDigestPoll();
        return;
      } else if (res.reason === "not-ready") {
        digestResult.set(groupId, t.tuningDigestNotReady);
        ui.toast(t.tuningDigestNotReady);
      } else if (res.reason === "unsupported" || res.reason === "access-sync") {
        snap.digestBlocker = res.reason === "access-sync" ? "sync" : res.digestBlocker;
        snap.digestSupported = false;
        const note = digestProblem()[1];
        digestResult.set(groupId, note);
        ui.toast(note, "bad");
        syncUi();
      } else {
        digestResult.set(groupId, res.reason || t.error);
        ui.toast(res.reason || t.error, "bad");
      }
      digestingGroup = res.digestingGroup || "";
    } catch (e) {
      digestUnknown = true;
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.error, "bad");
    } finally {
      if (!signal.aborted) {
        syncUi();
        if (digestingGroup) ensureDigestPoll();
      }
    }
  }
  function renderDigestGroups() {
    const picked = new Set(splitIdInput(draft.digest.groups));
    if (!snap.groups.length) {
      digestGroupFilter.bar.hidden = true;
      digestGroupList.classList.remove("is-scroll");
      digestGroupList.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningAmbientGroupsEmpty));
      return;
    }
    const { items, large } = digestGroupFilter.apply(snap.groups, picked);
    digestGroupList.classList.toggle("is-scroll", large);
    if (!items.length) {
      digestGroupList.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningGroupNoMatch));
      return;
    }
    const saved = new Set(splitIdInput(baseline.digest.groups));
    const digestUnsupported = snap.mode === "standard" || snap.online && !snap.digestSupported;
    replaceChoices(digestGroupList, ...items.map((g) => {
      const row = ui.h("div", "un-qqm-digest-row");
      const chip = groupCheck(ctx, t, g, picked.has(g.id), saved.has(g.id), () => {
        const next = new Set(splitIdInput(draft.digest.groups));
        if (next.has(g.id)) next.delete(g.id);
        else next.add(g.id);
        draft.digest.groups = [...next].join(", ");
        syncUi();
      }, digestUnsupported);
      const stat = snap.archiveStats.groups[g.id];
      const meta = ui.h(
        "span",
        "un-qqm-digest-meta un-qqm-tabular",
        fillTemplate(t.tuningArchiveGroupMeta, {
          messages: stat?.messages ?? 0,
          undigested: stat?.undigested ?? 0,
          digests: stat?.digests ?? 0
        })
      );
      const nowBtn = qqmBtn(
        ctx,
        digestingGroup === g.id ? t.tuningDigestRunning : t.tuningDigestNow,
        "nori-star-lens",
        {
          size: "sm",
          onClick: () => {
            void triggerDigestNow(g.id);
          }
        }
      );
      nowBtn.disabled = digestUnsupported || !snap.online || !snap.digestSupported || !stat || stat.undigested < 5 || !!digestingGroup;
      const live = digestUnsupported ? digestProblem()[0] : digestingGroup === g.id ? digestUnknown ? t.pollInterrupted : t.tuningDigestRunning : !baseline.archive.enabled || !baseline.digest.enabled ? t.digestOff : !saved.has(g.id) ? t.digestNotAllowed : !snap.online ? t.disconnected : !snap.digestSupported ? t.digestUnavailable : !g.listening ? t.notListening : t.digestWaiting;
      const reason = digestUnsupported ? "" : !snap.online ? t.disconnected : !snap.digestSupported ? t.digestUnavailable : digestingGroup ? t.tuningDigestBusy : !stat || stat.undigested < 5 ? t.digestMin : "";
      meta.prepend(ui.h("strong", null, live));
      if (reason && reason !== live && digestingGroup !== g.id) meta.append(ui.h("small", null, reason));
      if (digestResult.has(g.id)) meta.append(ui.h("small", null, digestResult.get(g.id)));
      nowBtn.dataset.choice = "once:" + g.id;
      row.append(chip, meta, nowBtn);
      return row;
    }));
  }
  function hydrateThresholds(keepInput) {
    ambHoursInput.value = draft.ambient.hours;
    const fields = [
      [ambCooldownInput, draft.ambient.cooldownMin],
      [ambMaxDayInput, draft.ambient.maxPerDay],
      [ambSpeakersInput, draft.ambient.minSpeakers],
      [ambMessagesInput, draft.ambient.minMessages],
      [ambChanceInput, draft.ambient.fallbackChance],
      [ambOwnerQuietInput, draft.ambient.ownerQuietSec],
      [ambSilentCdInput, draft.ambient.silentCooldownMin]
    ];
    for (const [input, value] of fields) {
      if (!keepInput || input.validity.valid) input.value = String(value);
    }
  }
  function hydrateLimitInputs(keepInput) {
    for (const key of LIMIT_KEYS) {
      const input = limitInputs[key];
      if (input && (!keepInput || input.validity.valid)) input.value = String(draft.limits[key]);
    }
    muteOnConflictCb.setChecked(draft.limits.muteOnConflict);
    pauseAfterErrorCb.setChecked(draft.limits.pauseAfterError);
    forceCustomPreset = detectLimitPreset(draft.limits) === "custom";
  }
  function renderOverrideAddOptions() {
    const prev = overrideGroupSelect.value;
    const avail = snap.groups.filter((g) => !draft.groupLimits[g.id]);
    const opts = [];
    for (const g of avail) {
      const o = doc.createElement("option");
      o.value = g.id;
      o.textContent = g.name === g.id ? g.id : `${g.name} \xB7 ${g.id}`;
      opts.push(o);
    }
    const manual = doc.createElement("option");
    manual.value = "__manual__";
    manual.textContent = t.groupOverrideManualOption;
    opts.push(manual);
    overrideGroupSelect.replaceChildren(...opts);
    if (prev && opts.some((o) => o.value === prev)) overrideGroupSelect.value = prev;
    else overrideGroupSelect.value = avail[0]?.id ?? "__manual__";
    overrideManualInput.hidden = overrideGroupSelect.value !== "__manual__";
  }
  function renderGroupOverrides() {
    renderOverrideAddOptions();
    const ids = Object.keys(draft.groupLimits).sort((a, b) => a.localeCompare(b));
    if (!ids.length) {
      overrideListEl.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.groupOverrideEmpty));
      return;
    }
    overrideListEl.replaceChildren(...ids.map((gid) => {
      const entry = draft.groupLimits[gid];
      const meta = snap.groups.find((g) => g.id === gid);
      const row = ui.h("div", "un-qqm-override-row");
      const head = ui.h("div", "un-qqm-override-head");
      const title = ui.h("span", "un-qqm-override-name", meta && meta.name !== gid ? `${meta.name} \xB7 ${gid}` : gid);
      tintChannel(title, gid);
      const seg = ui.segmented([
        { value: "quiet", label: t.limitPresetQuiet },
        { value: "daily", label: t.limitPresetDaily },
        { value: "active", label: t.limitPresetActive },
        { value: "custom", label: t.limitPresetCustom }
      ], {
        value: entry.preset,
        size: "sm",
        onSelect: (v) => {
          const nextPreset = v;
          if (nextPreset === "custom") {
            const eff = resolveEffectiveGroupLimits(draft.limits, entry);
            draft.groupLimits[gid] = {
              preset: "custom",
              maxSendsPer5Minutes: eff.maxSendsPer5Minutes,
              maxGroupPer10Minutes: eff.maxGroupPer10Minutes,
              maxPer180Sec: eff.maxPer180Sec,
              minIntervalSec: eff.minIntervalSec
            };
          } else {
            draft.groupLimits[gid] = { preset: nextPreset };
          }
          renderGroupOverrides();
          syncUi();
        }
      });
      const rmBtn = qqmBtn(ctx, t.groupOverrideRemove, "nori-ink-cross", {
        size: "sm",
        iconOnly: true,
        onClick: () => {
          delete draft.groupLimits[gid];
          renderGroupOverrides();
          syncUi();
        }
      });
      head.append(title, seg.el, rmBtn);
      row.append(head);
      if (entry.preset === "custom") {
        const eff = resolveEffectiveGroupLimits(draft.limits, entry);
        const grid = ui.h("div", "un-qqm-form-grid");
        const spec = [
          ["maxSendsPer5Minutes", t.groupOverrideSends],
          ["maxGroupPer10Minutes", t.groupOverrideWakes],
          ["maxPer180Sec", t.groupOverridePerson],
          ["minIntervalSec", t.groupOverrideGap]
        ];
        for (const [k, label] of spec) {
          const [, min, max] = LIMIT_RANGES[k];
          const inp = numInput(entry[k] ?? eff[k], min, max, (v) => {
            if (draft.groupLimits[gid]?.preset === "custom") {
              draft.groupLimits[gid][k] = v;
              syncUi();
            }
          });
          grid.append(fieldBox(label, inp));
        }
        row.append(grid);
      } else {
        const eff = resolveEffectiveGroupLimits(draft.limits, entry);
        row.append(ui.h("p", "un-qqm-desc un-qqm-tabular", fillTemplate(t.groupOverrideSummary, {
          sends: eff.maxSendsPer5Minutes,
          groupWakes: eff.maxGroupPer10Minutes,
          person: eff.maxPer180Sec,
          gap: eff.minIntervalSec
        })));
      }
      return row;
    }));
  }
  function renderQuotaCard() {
    const channels = limitWindows.channels;
    if (!channels.length) {
      quotaChanRow.hidden = true;
      quotaBarTrack.hidden = true;
      quotaHeaderText.hidden = true;
      quotaLinesEl.hidden = true;
      quotaNotesEl.hidden = true;
      quotaPresetPill.hidden = true;
      quotaOverridePill.hidden = true;
      quotaEmptyEl.hidden = false;
      quotaEmptyEl.textContent = snap.online ? t.quotaEmptyChannels : t.quotaOfflineNote;
      return;
    }
    const keyOf = (c) => `${c.kind}:${c.id}`;
    if (!selectedQuotaKey || !channels.some((c) => keyOf(c) === selectedQuotaKey)) {
      const hottest = [...channels].sort((a, b) => b.window.used - a.window.used || Number(b.listening) - Number(a.listening))[0];
      selectedQuotaKey = keyOf(hottest);
    }
    const active = channels.find((c) => keyOf(c) === selectedQuotaKey) ?? channels[0];
    quotaEmptyEl.hidden = snap.online;
    quotaEmptyEl.textContent = t.quotaOfflineNote;
    quotaBarTrack.hidden = false;
    quotaHeaderText.hidden = false;
    quotaLinesEl.hidden = false;
    quotaPresetPill.hidden = false;
    quotaPresetPill.textContent = presetLabelOf(active.preset);
    quotaOverridePill.hidden = !active.overridden;
    quotaChanRow.hidden = channels.length < 2;
    if (channels.length >= 2) {
      replaceChoices(quotaChanRow, ...channels.map((c) => {
        const key = keyOf(c);
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "un-qqm-chip-btn un-qqm-tabular";
        btn.dataset.choice = key;
        const isSel = key === selectedQuotaKey;
        btn.setAttribute("aria-pressed", String(isSel));
        btn.classList.toggle("is-active", isSel);
        btn.textContent = `${c.name} \xB7 ${c.window.used}/${c.window.limit}`;
        btn.addEventListener("click", () => {
          selectedQuotaKey = key;
          renderQuotaCard();
          ensureQuotaTick();
        }, { signal });
        return btn;
      }));
    }
    const elapsedMs = Math.max(0, Date.now() - limitWindowsClientMs);
    const fmt = formatQuotaStatusLines(t, active.window, {
      isDm: active.kind === "dm",
      splitBubbles: draft.split.enabled && (!draft.sharedAccount.enabled || draft.split.allowInSharedAccount),
      nowMs: Date.now(),
      elapsedMs
    });
    const pct = active.window.limit > 0 ? Math.min(100, Math.round(active.window.used / active.window.limit * 100)) : 100;
    quotaBarTrack.setAttribute("aria-valuemax", String(Math.max(1, active.window.limit)));
    quotaBarTrack.setAttribute("aria-valuenow", String(active.window.used));
    quotaBarFill.style.width = `${pct}%`;
    quotaCard.dataset.tone = fmt.tone;
    quotaHeaderText.textContent = fmt.header;
    quotaLinesEl.replaceChildren(...fmt.lines.map((line) => ui.h("p", "un-qqm-quota-line", line)));
    quotaNotesEl.hidden = !fmt.notes.length;
    quotaNotesEl.replaceChildren(...fmt.notes.map((note) => ui.h("p", "un-qqm-desc", note)));
  }
  async function refreshLimitWindows() {
    if (quotaRefreshing || signal.aborted) return;
    quotaRefreshing = true;
    try {
      const next = await ctx.invoke("limitWindows", []);
      if (signal.aborted) return;
      limitWindows = next;
      limitWindowsClientMs = Date.now();
      renderQuotaCard();
      ensureQuotaTick();
    } catch {
    } finally {
      quotaRefreshing = false;
    }
  }
  function ensureQuotaTick() {
    if (quotaTickTimer || signal.aborted) return;
    if (!limitsSheet.el.open) return;
    const active = limitWindows.channels.find((c) => `${c.kind}:${c.id}` === selectedQuotaKey) ?? limitWindows.channels[0];
    const hasCountdown = !!active && active.window.nextRecoverMs !== null && active.window.attempted > 0;
    if (!hasCountdown && !snap.online) return;
    quotaTickTimer = true;
    ctx.timeout(() => {
      quotaTickTimer = false;
      if (signal.aborted || !limitsSheet.el.open) return;
      quotaPollTicks++;
      const cur = limitWindows.channels.find((c) => `${c.kind}:${c.id}` === selectedQuotaKey) ?? limitWindows.channels[0];
      const elapsedMs = Date.now() - limitWindowsClientMs;
      const expired = !!cur && cur.window.nextRecoverMs !== null && cur.window.attempted > 0 && elapsedMs >= cur.window.nextRecoverMs;
      if (expired || snap.online && quotaPollTicks >= 5) {
        quotaPollTicks = 0;
        void refreshLimitWindows();
      } else {
        renderQuotaCard();
      }
      ensureQuotaTick();
    }, 1e3);
  }
  limitsSheet.el.addEventListener("toggle", () => {
    if (limitsSheet.el.open) {
      quotaPollTicks = 0;
      void refreshLimitWindows();
    }
  }, { signal });
  function hydrateControlsFromDraft(keepInput = false) {
    const setNumber = (input, value) => {
      if (!keepInput || input.validity.valid) input.value = String(value);
    };
    wakeWordsEditor.setValues(splitTokenInput(draft.wakeWords), keepInput);
    wakeOnReplyCb.setChecked(draft.wakeOnReply);
    wakeOnOwnerCb.setChecked(draft.sharedAccount.wakeOnOwner);
    ignoreEditor.setValues(splitIdInput(draft.ignoreUsers), keepInput);
    proactiveEnabledCb.setChecked(draft.proactive.enabled);
    proactiveModeSeg.setValue(draft.proactive.filterMode);
    proactiveAllowUnlistedCb.setChecked(draft.proactive.allowUnlisted);
    hydrateLimitInputs(keepInput);
    renderGroupOverrides();
    ambEnabledCb.setChecked(draft.ambient.enabled);
    ambKwEditor.setValues(splitTokenInput(draft.ambient.keywords), keepInput);
    hydrateThresholds(keepInput);
    mediaCb.setChecked(draft.media.enabled);
    backfillCb.setChecked(draft.backfill);
    splitEnabledCb.setChecked(draft.split.enabled);
    splitAllowSharedCb.setChecked(draft.split.allowInSharedAccount);
    splitPaceSeg.setValue(draft.split.pace);
    setNumber(splitMaxPartsInput, draft.split.maxParts);
    setNumber(splitMaxTotalSecInput, draft.split.maxTotalSec);
    setNumber(maxLinesInput, draft.scene.maxLines);
    setNumber(maxTokensInput, draft.scene.maxTokens);
    setNumber(maxAgeInput, draft.scene.maxAgeHours);
    stdDeliverySeg.setValue(draft.scene.standardMode === "compact" ? "compact" : "incremental");
    sharedCb.setChecked(draft.sharedAccount.enabled);
    sharedLabelInput.value = draft.sharedAccount.label;
    archEnabledCb.setChecked(draft.archive.enabled);
    setNumber(archDaysInput, draft.archive.retentionDays);
    digestEnabledCb.setChecked(draft.digest.enabled);
    setNumber(digestBatchInput, draft.digest.batchMessages);
    setNumber(digestIntervalInput, draft.digest.intervalMin);
    setNumber(digestMaxDayInput, draft.digest.maxPerDay);
    setNumber(digestMaxGlobalDayInput, draft.digest.maxGlobalPerDay);
    sigEnabledCb.setChecked(draft.signature.enabled);
    sigDmCb.setChecked(draft.signature.applyToDm);
    sigPosSeg.setValue(draft.signature.position);
    sigModeSeg.setValue(draft.signature.mode);
    sigSepSeg.setValue(draft.signature.separator);
    sigTextInput.value = draft.signature.text;
    sigRemoteInput.value = draft.signature.remoteUrl;
    pokeModeSeg.setValue(draft.poke.mode);
    pokeFixedInput.value = draft.poke.fixedReplies;
    pokeLlmInput.value = draft.poke.llmPrompt;
    pokeIncludeCtxCb.setChecked(draft.poke.includeContext);
    pokeAllowDmCb.setChecked(draft.poke.allowDm);
    setNumber(pokeCooldownInput, draft.poke.cooldownSec);
    welcomeModeSeg.setValue(draft.welcome.mode);
    welcomeGroupsInput.value = draft.welcome.groups;
    welcomeFixedInput.value = draft.welcome.fixedReplies;
    welcomeLlmInput.value = draft.welcome.llmPrompt;
    welcomeIncludeCtxCb.setChecked(draft.welcome.includeContext);
    welcomeMentionCb.setChecked(draft.welcome.mentionNewMember);
    setNumber(welcomeCooldownInput, draft.welcome.cooldownSec);
  }
  function renderPeerRules() {
    if (!draft.sharedBotPeers.length) {
      peerListEl.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningPeerEmpty));
      return;
    }
    peerListEl.replaceChildren(...draft.sharedBotPeers.map((rule, idx) => {
      const row = ui.h("div", "un-qqm-peer-row");
      const info = ui.h("div", "un-qqm-peer-info");
      info.append(ui.h("span", "mono un-qqm-peer-id", rule.userId));
      if (rule.botName) info.append(ui.pill(rule.botName, "plain"));
      for (const m of rule.markers) info.append(ui.h("span", "un-qqm-peer-marker", m));
      if (rule.matchActionPrefix) info.append(ui.h("span", "un-qqm-peer-marker", t.tuningPeerActionPrefix));
      const rm = qqmBtn(ctx, t.tuningPeerRemove, "nori-ink-cross", {
        size: "sm",
        iconOnly: true,
        onClick: () => {
          draft.sharedBotPeers.splice(idx, 1);
          syncUi();
        }
      });
      row.append(info, rm);
      return row;
    }));
  }
  function computeDiff() {
    const qqmote = {};
    const proactive = {};
    const limits = {};
    const split = {};
    const ambient = {};
    const archive = {};
    const signature = {};
    const notices = {};
    let hasHot = false;
    const cold = coldFields.filter((field) => field.read(draft) !== field.read(baseline));
    const hasCold = cold.length > 0;
    for (const k of LIMIT_KEYS) {
      if (draft.limits[k] !== baseline.limits[k]) {
        limits[`worlds.qqmote.limits.${k}`] = draft.limits[k];
        hasHot = true;
      }
    }
    if (draft.limits.muteOnConflict !== baseline.limits.muteOnConflict) {
      limits["worlds.qqmote.limits.muteOnConflict"] = draft.limits.muteOnConflict;
      hasHot = true;
    }
    if (draft.limits.pauseAfterError !== baseline.limits.pauseAfterError) {
      limits["worlds.qqmote.limits.pauseAfterError"] = draft.limits.pauseAfterError;
      hasHot = true;
    }
    const glNew = serializeGroupLimits(draft.groupLimits);
    const glOld = serializeGroupLimits(baseline.groupLimits);
    if (glNew !== glOld) {
      limits["worlds.qqmote.groupLimits"] = glNew;
      hasHot = true;
    }
    const wwNew = normList(draft.wakeWords);
    const wwOld = normList(baseline.wakeWords);
    if (wwNew !== wwOld) {
      qqmote["worlds.qqmote.wakeWords"] = wwNew;
      hasHot = true;
    }
    if (draft.wakeOnReply !== baseline.wakeOnReply) {
      qqmote["worlds.qqmote.wakeOnReply"] = draft.wakeOnReply;
      hasHot = true;
    }
    const igNew = normList(draft.ignoreUsers, true);
    const igOld = normList(baseline.ignoreUsers, true);
    if (igNew !== igOld) {
      qqmote["worlds.qqmote.ignoreUsers"] = igNew;
      hasHot = true;
    }
    const peerNew = serializePeers(draft.sharedBotPeers);
    const peerOld = serializePeers(baseline.sharedBotPeers);
    if (peerNew !== peerOld) {
      qqmote["worlds.qqmote.sharedBotPeers"] = peerNew;
      hasHot = true;
    }
    if (draft.backfill !== baseline.backfill) {
      qqmote["worlds.qqmote.backfill"] = draft.backfill;
      hasHot = true;
    }
    if (draft.media.enabled !== baseline.media.enabled) {
      qqmote["worlds.qqmote.media.enabled"] = draft.media.enabled;
      hasHot = true;
    }
    for (const field of cold) qqmote[`worlds.qqmote.${field.key}`] = field.read(draft);
    if ((draft.scene.standardMode ?? "incremental") !== (baseline.scene.standardMode ?? "incremental")) {
      qqmote["worlds.qqmote.scene.standardMode"] = draft.scene.standardMode ?? "incremental";
      hasHot = true;
    }
    const splitKeys = ["enabled", "allowInSharedAccount", "maxParts", "pace", "maxTotalSec"];
    for (const k of splitKeys) {
      if (draft.split[k] !== baseline.split[k]) {
        split[`worlds.qqmote.split.${k}`] = draft.split[k];
        hasHot = true;
      }
    }
    if (draft.sharedAccount.wakeOnOwner !== baseline.sharedAccount.wakeOnOwner) {
      qqmote["worlds.qqmote.sharedAccount.wakeOnOwner"] = draft.sharedAccount.wakeOnOwner;
      hasHot = true;
    }
    const ambKeys = [
      "enabled",
      "hours",
      "cooldownMin",
      "maxPerDay",
      "minSpeakers",
      "minMessages",
      "fallbackChance",
      "ownerQuietSec",
      "silentCooldownMin"
    ];
    for (const k of ambKeys) {
      if (draft.ambient[k] !== baseline.ambient[k]) {
        ambient[`worlds.qqmote.ambient.${k}`] = draft.ambient[k];
        hasHot = true;
      }
    }
    const agNew = normList(draft.ambient.groups, true);
    const agOld = normList(baseline.ambient.groups, true);
    if (agNew !== agOld) {
      ambient["worlds.qqmote.ambient.groups"] = agNew;
      hasHot = true;
    }
    const akNew = normList(draft.ambient.keywords);
    const akOld = normList(baseline.ambient.keywords);
    if (akNew !== akOld) {
      ambient["worlds.qqmote.ambient.keywords"] = akNew;
      hasHot = true;
    }
    if (draft.archive.enabled !== baseline.archive.enabled) {
      archive["worlds.qqmote.archive.enabled"] = draft.archive.enabled;
      hasHot = true;
    }
    if (draft.archive.retentionDays !== baseline.archive.retentionDays) {
      archive["worlds.qqmote.archive.retentionDays"] = draft.archive.retentionDays;
      hasHot = true;
    }
    if (draft.digest.enabled !== baseline.digest.enabled) {
      archive["worlds.qqmote.digest.enabled"] = draft.digest.enabled;
      hasHot = true;
    }
    const dgNew = normList(draft.digest.groups, true);
    const dgOld = normList(baseline.digest.groups, true);
    if (dgNew !== dgOld) {
      archive["worlds.qqmote.digest.groups"] = dgNew;
      hasHot = true;
    }
    if (draft.digest.batchMessages !== baseline.digest.batchMessages) {
      archive["worlds.qqmote.digest.batchMessages"] = draft.digest.batchMessages;
      hasHot = true;
    }
    if (draft.digest.intervalMin !== baseline.digest.intervalMin) {
      archive["worlds.qqmote.digest.intervalMin"] = draft.digest.intervalMin;
      hasHot = true;
    }
    if (draft.digest.maxPerDay !== baseline.digest.maxPerDay) {
      archive["worlds.qqmote.digest.maxPerDay"] = draft.digest.maxPerDay;
      hasHot = true;
    }
    if (draft.digest.maxGlobalPerDay !== baseline.digest.maxGlobalPerDay) {
      archive["worlds.qqmote.digest.maxGlobalPerDay"] = draft.digest.maxGlobalPerDay;
      hasHot = true;
    }
    if (draft.signature.enabled !== baseline.signature.enabled) {
      signature["worlds.qqmote.signature.enabled"] = draft.signature.enabled;
      hasHot = true;
    }
    if (draft.signature.position !== baseline.signature.position) {
      signature["worlds.qqmote.signature.position"] = draft.signature.position;
      hasHot = true;
    }
    if (draft.signature.mode !== baseline.signature.mode) {
      signature["worlds.qqmote.signature.mode"] = draft.signature.mode;
      hasHot = true;
    }
    if (draft.signature.text !== baseline.signature.text) {
      signature["worlds.qqmote.signature.text"] = draft.signature.text;
      hasHot = true;
    }
    if (draft.signature.separator !== baseline.signature.separator) {
      signature["worlds.qqmote.signature.separator"] = draft.signature.separator;
      hasHot = true;
    }
    if (draft.signature.applyToDm !== baseline.signature.applyToDm) {
      signature["worlds.qqmote.signature.applyToDm"] = draft.signature.applyToDm;
      hasHot = true;
    }
    if (draft.signature.remoteUrl.trim() !== baseline.signature.remoteUrl.trim()) {
      signature["worlds.qqmote.signature.remoteUrl"] = draft.signature.remoteUrl.trim();
      hasHot = true;
    }
    const pokeKeys = ["mode", "fixedReplies", "llmPrompt", "includeContext", "allowDm", "cooldownSec"];
    for (const k of pokeKeys) {
      if (draft.poke[k] !== baseline.poke[k]) {
        notices[`worlds.qqmote.poke.${k}`] = draft.poke[k];
        hasHot = true;
      }
    }
    const welcomeKeys = ["mode", "fixedReplies", "llmPrompt", "includeContext", "mentionNewMember", "cooldownSec"];
    for (const k of welcomeKeys) {
      if (draft.welcome[k] !== baseline.welcome[k]) {
        notices[`worlds.qqmote.welcome.${k}`] = draft.welcome[k];
        hasHot = true;
      }
    }
    const wgNew = normList(draft.welcome.groups, true);
    const wgOld = normList(baseline.welcome.groups, true);
    if (wgNew !== wgOld) {
      notices["worlds.qqmote.welcome.groups"] = wgNew;
      hasHot = true;
    }
    if (draft.proactive.enabled !== baseline.proactive.enabled) {
      proactive["worlds.qqmote.proactive.enabled"] = draft.proactive.enabled;
      hasHot = true;
    }
    if (draft.proactive.filterMode !== baseline.proactive.filterMode) {
      proactive["worlds.qqmote.proactive.filterMode"] = draft.proactive.filterMode;
      hasHot = true;
    }
    const pgNew = normList(draft.proactive.allowGroups, true);
    const pgOld = normList(baseline.proactive.allowGroups, true);
    if (pgNew !== pgOld) {
      proactive["worlds.qqmote.proactive.allowGroups"] = pgNew;
      hasHot = true;
    }
    const puNew = normList(draft.proactive.allowUsers, true);
    const puOld = normList(baseline.proactive.allowUsers, true);
    if (puNew !== puOld) {
      proactive["worlds.qqmote.proactive.allowUsers"] = puNew;
      hasHot = true;
    }
    if (draft.proactive.allowUnlisted !== baseline.proactive.allowUnlisted) {
      proactive["worlds.qqmote.proactive.allowUnlisted"] = draft.proactive.allowUnlisted;
      hasHot = true;
    }
    const pending = wakeWordsEditor.hasPending() || ignoreEditor.hasPending() || ambKwEditor.hasPending() || peerPending();
    return { qqmote, proactive, limits, split, ambient, archive, signature, notices, cold, hasCold, dirty: hasHot || hasCold || !!numbers.invalid() || pending };
  }
  function syncUi() {
    const isStandard = snap.mode === "standard";
    const ambUnsupported = isStandard || snap.online && snap.ambientSupported === false;
    const digestUnsupported = isStandard || snap.online && !snap.digestSupported;
    stdCompatBanner.hidden = !isStandard;
    stdDeliveryBlock.hidden = snap.mode === "single-core";
    const wwList = splitTokenInput(draft.wakeWords);
    const igList = splitIdInput(draft.ignoreUsers);
    wakeOnOwnerCb.input.disabled = !draft.sharedAccount.enabled;
    wakeOnOwnerNeedPill.hidden = draft.sharedAccount.enabled;
    wakeSheet.note.textContent = fillTemplate(t.tuningNoteWake, { words: wwList.length, ignored: igList.length, reply: draft.wakeOnReply ? t.tuningOn : t.tuningOff });
    wakeAdv.note.textContent = fillTemplate(t.tuningAdvWakeNote, { ignored: igList.length, peers: draft.sharedBotPeers.length });
    renderPeerRules();
    const activeProactiveGroups = effectiveProactiveGroupSet(draft.proactive).size;
    const activeProactiveUsers = effectiveProactiveUserSet(draft.proactive).size;
    proactiveBody.classList.toggle("is-muted", !draft.proactive.enabled);
    proactiveBody.inert = !draft.proactive.enabled;
    proactiveAllowUnlistedCb.input.disabled = !draft.proactive.enabled;
    proactiveSheet.note.textContent = !draft.proactive.enabled ? t.tuningOff : fillTemplate(
      draft.proactive.allowUnlisted ? t.tuningNoteProactiveUnlisted : t.tuningNoteProactiveWhitelist,
      { groups: activeProactiveGroups, users: activeProactiveUsers }
    );
    proactiveAdv.note.textContent = draft.proactive.allowUnlisted ? t.tuningAdvProactiveOn : t.tuningAdvProactiveOff;
    renderProactiveLists();
    const activePreset = forceCustomPreset ? "custom" : detectLimitPreset(draft.limits);
    limitPresetSeg.setValue(activePreset);
    limitPresetDesc.textContent = presetDescOf(activePreset);
    const overrideIds = Object.keys(draft.groupLimits);
    limitsSheet.note.textContent = overrideIds.length ? fillTemplate(t.tuningNoteLimitsOverrides, { preset: presetLabelOf(activePreset), sends: draft.limits.maxSendsPer5Minutes, overrides: overrideIds.length }) : fillTemplate(t.tuningNoteLimitsPreset, { preset: presetLabelOf(activePreset), sends: draft.limits.maxSendsPer5Minutes });
    limitsAdv.note.textContent = fillTemplate(t.groupOverrideSummary, {
      sends: draft.limits.maxSendsPer5Minutes,
      groupWakes: draft.limits.maxGroupPer10Minutes,
      person: draft.limits.maxPer180Sec,
      gap: draft.limits.minIntervalSec
    });
    const exceedsGlobal = overrideIds.some((gid) => resolveEffectiveGroupLimits(draft.limits, draft.groupLimits[gid]).maxGroupPer10Minutes > draft.limits.maxGlobalPerMinute);
    overrideGlobalHint.hidden = !exceedsGlobal;
    overrideGlobalHint.textContent = fillTemplate(t.groupOverrideGlobalCapHint, { globalMin: draft.limits.maxGlobalPerMinute });
    renderQuotaCard();
    const splitActive = draft.split.enabled && (!draft.sharedAccount.enabled || draft.split.allowInSharedAccount);
    splitAllowSharedCb.input.disabled = !draft.sharedAccount.enabled || !draft.split.enabled;
    splitAllowSharedNeedPill.hidden = draft.sharedAccount.enabled;
    splitConflictBanner.hidden = !draft.sharedAccount.enabled;
    splitSigNotice.hidden = draft.sharedAccount.enabled || !draft.signature.enabled || !draft.split.enabled;
    splitBody.classList.toggle("is-muted", !draft.split.enabled);
    const paceLabel = draft.split.pace === "none" ? t.splitPaceNone : draft.split.pace === "fast" ? t.splitPaceFast : draft.split.pace === "slow" ? t.splitPaceSlow : t.splitPaceNormal;
    splitSheet.note.textContent = !draft.split.enabled ? t.tuningOff : draft.sharedAccount.enabled && !draft.split.allowInSharedAccount ? t.tuningNoteSplitPausedShared : splitActive ? fillTemplate(t.tuningNoteSplitOn, { maxParts: draft.split.maxParts, pace: paceLabel }) : t.tuningOff;
    const ambGrpList = splitIdInput(draft.ambient.groups);
    const hoursText = draft.ambient.hours.trim() || t.tuningHoursAny;
    ambUnsupportedPill.hidden = !ambUnsupported;
    ambStdNote.hidden = !ambUnsupported;
    ambStdNote.textContent = isStandard ? t.tuningAmbientStandardNote : t.ambientUnavailable;
    ambControlsWrap.inert = ambUnsupported;
    ambControlsWrap.classList.toggle("un-qqm-disabled-zone", ambUnsupported);
    ambEnabledCb.input.disabled = ambUnsupported;
    ambKwEditor.setDisabled(ambUnsupported);
    for (const input of [
      ambHoursInput,
      ambCooldownInput,
      ambMaxDayInput,
      ambSpeakersInput,
      ambMessagesInput,
      ambChanceInput,
      ambOwnerQuietInput,
      ambSilentCdInput
    ]) {
      input.disabled = ambUnsupported;
    }
    ambSheet.note.textContent = isStandard ? t.standardUnsupportedShort : !snap.online ? t.disconnected : snap.ambientSupported === false ? t.ambientUnavailable : draft.ambient.enabled ? fillTemplate(t.tuningNoteAmbientOn, { on: t.tuningOn, groups: ambGrpList.length, cooldown: draft.ambient.cooldownMin }) : t.tuningOff;
    ambAdv.note.textContent = fillTemplate(t.tuningAdvAmbientNote, {
      hours: hoursText,
      cooldown: draft.ambient.cooldownMin,
      maxPerDay: draft.ambient.maxPerDay
    });
    ambBody.classList.toggle("is-muted", !draft.ambient.enabled || ambUnsupported);
    renderAmbientGroups();
    mediaSheet.note.textContent = fillTemplate(t.tuningNoteMedia, { lines: draft.scene.maxLines, tokens: draft.scene.maxTokens, media: draft.media.enabled ? t.tuningOn : t.tuningOff });
    mediaAdv.note.textContent = fillTemplate(t.tuningAdvMediaNote, {
      lines: draft.scene.maxLines,
      tokens: draft.scene.maxTokens,
      shared: draft.sharedAccount.enabled ? t.tuningOn : t.tuningOff
    });
    const dgList = splitIdInput(draft.digest.groups);
    if (!draft.archive.enabled) {
      archSheet.note.textContent = t.tuningOff;
    } else if (digestUnsupported) {
      archSheet.note.textContent = fillTemplate(t.digestBlockedTotal, { messages: snap.archiveStats.totalMessages, reason: digestProblem()[0] });
    } else if (!draft.digest.enabled) {
      archSheet.note.textContent = fillTemplate(t.tuningNoteArchiveOnly, { messages: snap.archiveStats.totalMessages });
    } else {
      archSheet.note.textContent = fillTemplate(t.tuningNoteArchiveOn, {
        messages: snap.archiveStats.totalMessages,
        digests: snap.archiveStats.totalDigests,
        groups: dgList.length
      });
    }
    archAdv.note.textContent = fillTemplate(t.tuningAdvArchiveNote, {
      days: draft.archive.retentionDays,
      batch: draft.digest.batchMessages,
      interval: draft.digest.intervalMin
    });
    digestUnsupportedPill.hidden = !digestUnsupported;
    digestUnsupportedNote.hidden = !digestUnsupported;
    digestUnsupportedPill.textContent = digestProblem()[0];
    digestUnsupportedNote.textContent = digestProblem()[1];
    digestEnabledCb.input.disabled = digestUnsupported;
    digestGroupsBlock.inert = digestUnsupported;
    digestGroupsBlock.classList.toggle("un-qqm-disabled-zone", digestUnsupported);
    for (const input of [digestBatchInput, digestIntervalInput, digestMaxDayInput, digestMaxGlobalDayInput]) {
      input.disabled = digestUnsupported;
    }
    archDaysInput.disabled = false;
    digestBody.classList.toggle("is-muted", !draft.archive.enabled);
    renderDigestGroups();
    sigTextInput.placeholder = draft.signature.mode === "random" ? t.tuningSigPlaceholderRandom : draft.signature.mode === "template" ? t.tuningSigPlaceholderTemplate : t.tuningSigPlaceholderStatic;
    sigTemplateHelp.hidden = draft.signature.mode !== "template";
    const posLabel = draft.signature.position === "prefix" ? t.tuningSigPosPrefix : t.tuningSigPosSuffix;
    const modeLabel = draft.signature.mode === "random" ? t.tuningSigModeRandom : draft.signature.mode === "template" ? t.tuningSigModeTemplate : t.tuningSigModeStatic;
    const sepLabel = draft.signature.separator === "space" ? t.tuningSigSepSpace : draft.signature.separator === "newline" ? t.tuningSigSepNewline : t.tuningSigSepNone;
    sigPreview.hidden = !draft.signature.enabled;
    if (!draft.signature.enabled) {
      sigSheet.note.textContent = t.tuningOff;
    } else {
      const sample = previewSignatureText(draft.signature, t.tuningSigPreviewSampleBody, t.tuningSigRemoteTag, snap.timezone);
      sigPreview.textContent = fillTemplate(t.tuningSigPreviewSample, { sample });
      sigSheet.note.textContent = fillTemplate(t.tuningNoteSigOn, { pos: posLabel, mode: modeLabel });
    }
    sigAdv.note.textContent = fillTemplate(t.tuningAdvSignatureNote, { mode: modeLabel, sep: sepLabel });
    sigBody.classList.toggle("is-muted", !draft.signature.enabled);
    const nModeLabel = (m) => m === "fixed" ? t.noticeModeFixed : m === "llm" ? t.noticeModeLlm : t.noticeModeOff;
    const pokeOff = draft.poke.mode === "off";
    pokeDetails.hidden = pokeOff;
    pokeFixedBox.hidden = draft.poke.mode !== "fixed";
    pokeLlmBox.hidden = draft.poke.mode !== "llm";
    pokeAllowDmRow.hidden = pokeOff;
    pokeIncludeCtxRow.hidden = draft.poke.mode !== "llm";
    const welcomeOff = draft.welcome.mode === "off";
    welcomeDetails.hidden = welcomeOff;
    welcomeGroupsBox.hidden = welcomeOff;
    welcomeFixedBox.hidden = draft.welcome.mode !== "fixed";
    welcomeLlmBox.hidden = draft.welcome.mode !== "llm";
    welcomeMentionRow.hidden = welcomeOff;
    welcomeIncludeCtxRow.hidden = draft.welcome.mode !== "llm";
    noticesSheet.note.textContent = pokeOff && welcomeOff ? t.tuningNoteNoticesOff : fillTemplate(t.tuningNoteNotices, { poke: nModeLabel(draft.poke.mode), welcome: nModeLabel(draft.welcome.mode) });
    const diff = computeDiff();
    const general = Object.keys(diff.qqmote);
    const mediaField = (key) => /\.(scene|media)\.|\.backfill$|\.sharedAccount\.(enabled|label)$/.test(key);
    const mark = (sheet, changed) => {
      if (changed) sheet.note.textContent = `${t.pending} \xB7 ${sheet.note.textContent}`;
    };
    mark(limitsSheet, !!Object.keys(diff.limits).length);
    mark(proactiveSheet, !!Object.keys(diff.proactive).length);
    mark(splitSheet, !!Object.keys(diff.split).length);
    mark(archSheet, !!Object.keys(diff.archive).length);
    mark(ambSheet, !!Object.keys(diff.ambient).length || ambKwEditor.hasPending());
    mark(sigSheet, !!Object.keys(diff.signature).length);
    mark(noticesSheet, !!Object.keys(diff.notices).length);
    mark(wakeSheet, general.some((k) => !mediaField(k)) || wakeWordsEditor.hasPending() || ignoreEditor.hasPending() || peerPending());
    mark(mediaSheet, general.some(mediaField));
    const { dirty, hasCold } = diff;
    const needsRestart = (hasCold || pendingRestart.size > 0) && snap.enabled;
    saveBar.classList.toggle("is-dirty", dirty);
    saveBar.classList.toggle("is-pending", needsRestart);
    presetQuiet.disabled = presetDaily.disabled = presetTest.disabled = saving || isStandard;
    presetRow.classList.toggle("un-qqm-disabled-zone", isStandard);
    presetRow.title = isStandard ? t.tuningAmbientStandardNote : "";
    discardBtn.hidden = !dirty;
    saveOnlyBtn.hidden = !(dirty && needsRestart);
    savePrimaryBtn.disabled = saving || !dirty && !needsRestart;
    saveOnlyBtn.disabled = saving || !dirty;
    discardBtn.disabled = saving;
    const primaryLabel = savePrimaryBtn.querySelector("span");
    if (primaryLabel) {
      primaryLabel.textContent = needsRestart ? dirty ? t.tuningSaveRestart : t.tuningRestartOnly : hasCold ? t.tuningSaveOnly : t.tuningSaveHot;
    }
    const status = [];
    if (peerPending()) status.push(t.peerPending);
    if (readbackFailed) status.push(t.tuningReadbackFailed);
    if (parseActiveHours(draft.ambient.hours) === void 0) status.push(t.tuningBadHours);
    if (pendingRestart.size) status.push(fillTemplate(t.tuningPendingRestart, { fields: [...pendingRestart].join(" / ") }));
    if (dirty) {
      if (saveReport) status.push(saveReport);
      const remaining = groups.filter((g) => Object.keys(diff[g.key]).length).map((g) => g.label);
      status.push(saveReport && remaining.length ? fillTemplate(t.tuningRemaining, { groups: remaining.join(" / ") }) : hasCold ? t.tuningDirtyCold : t.tuningDirtyHot);
    }
    saveStatus.textContent = status.join(" \xB7 ") || t.tuningClean;
  }
  function validateDraft() {
    if (peerPending()) {
      revealInput(peerQqInput);
      return t.peerPending;
    }
    const inRange = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
    if (parseActiveHours(draft.ambient.hours) === void 0) {
      revealInput(ambHoursInput);
      return t.tuningBadHours;
    }
    if (!inRange(draft.ambient.cooldownMin, 5, 720) || !inRange(draft.ambient.maxPerDay, 1, 50) || !inRange(draft.ambient.minSpeakers, 2, 10) || !inRange(draft.ambient.minMessages, 3, 30) || !inRange(draft.ambient.fallbackChance, 0, 100) || !inRange(draft.ambient.ownerQuietSec, 0, 3600) || !inRange(draft.ambient.silentCooldownMin, 1, 120) || !inRange(draft.scene.maxLines, 10, 100) || !inRange(draft.scene.maxTokens, 800, 12e3) || !inRange(draft.scene.maxAgeHours, 1, 24) || !inRange(draft.archive.retentionDays, 1, 14) || !inRange(draft.digest.batchMessages, 30, 300) || !inRange(draft.digest.intervalMin, 30, 720) || !inRange(draft.digest.maxPerDay, 1, 24) || !inRange(draft.digest.maxGlobalPerDay, 1, 100)) {
      return t.tuningBadRange;
    }
    for (const id of splitIdInput(draft.ignoreUsers)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    for (const id of splitIdInput(draft.proactive.allowGroups)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    for (const id of splitIdInput(draft.proactive.allowUsers)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    if (!inRange(draft.poke.cooldownSec, 0, 600) || !inRange(draft.welcome.cooldownSec, 0, 600) || !inRange(draft.split.maxParts, 2, 6) || !inRange(draft.split.maxTotalSec, 0, 30)) {
      return t.tuningBadRange;
    }
    for (const id of splitIdInput(draft.welcome.groups)) {
      if (!isValidQqId(id)) return t.tuningBadQq;
    }
    for (const k of LIMIT_KEYS) {
      const [, min, max] = LIMIT_RANGES[k];
      if (!inRange(draft.limits[k], min, max)) return t.tuningBadRange;
    }
    if (draft.limits.backoffMaxSec < draft.limits.backoffBaseSec) {
      revealInput(limitInputs.backoffMaxSec);
      return t.tuningBadBackoffOrder;
    }
    for (const [gid, entry] of Object.entries(draft.groupLimits)) {
      if (!isValidQqId(gid)) return t.tuningBadQq;
      if (entry.preset === "custom") {
        for (const k of GROUP_OVERRIDE_NUM_KEYS) {
          const v = entry[k];
          const [, min, max] = LIMIT_RANGES[k];
          if (v !== void 0 && !inRange(v, min, max)) return t.tuningBadRange;
        }
      }
    }
    if (draft.signature.remoteUrl.trim() && !isAllowedRemoteUrl(draft.signature.remoteUrl)) {
      return t.tuningSigBadUrl;
    }
    return null;
  }
  async function submitSave(withRestart) {
    if (saving || signal.aborted || !numbers.validate()) return;
    if (!wakeWordsEditor.commitPending() || !ignoreEditor.commitPending() || !ambKwEditor.commitPending()) return;
    const err = validateDraft();
    if (err) {
      ui.toast(err, "bad");
      return;
    }
    const diff = computeDiff();
    if (!diff.dirty && !(pendingRestart.size && withRestart)) return;
    const submitted = cloneCfg(draft);
    const confirmed = [];
    saveReport = "";
    saving = true;
    const lock = ui.disable(savePrimaryBtn, saveOnlyBtn, discardBtn, reloadBtn, presetQuiet, presetDaily, presetTest);
    try {
      for (const { key, id, label } of groups) {
        if (!Object.keys(diff[key]).length) continue;
        await ctx.setConfig(id, diff[key]);
        if (signal.aborted) return;
        confirmed.push(label);
        if (key === "qqmote") {
          const { proactive, limits, groupLimits, split, ambient, archive, digest, signature, poke, welcome } = baseline;
          baseline = { ...submitted, proactive, limits, groupLimits, split, ambient, archive, digest, signature, poke, welcome };
          for (const field of diff.cold) pendingRestart.add(field.label);
        } else if (key === "proactive") {
          baseline = { ...baseline, proactive: { ...submitted.proactive } };
        } else if (key === "limits") {
          baseline = { ...baseline, limits: cloneLimits(submitted.limits), groupLimits: cloneGroupLimits(submitted.groupLimits) };
        } else if (key === "split") {
          baseline = { ...baseline, split: { ...submitted.split } };
        } else if (key === "archive") {
          baseline = { ...baseline, archive: submitted.archive, digest: submitted.digest };
        } else if (key === "notices") {
          baseline = { ...baseline, poke: submitted.poke, welcome: submitted.welcome };
        } else {
          baseline = { ...baseline, [key]: submitted[key] };
        }
      }
      if (withRestart && snap.enabled && pendingRestart.size) {
        const result = await ctx.invoke("restart", []);
        if (signal.aborted) return;
        if (!result.restarted) throw Error(t.tuningSavedOnly);
        pendingRestart.clear();
        await ctx.refresh();
        if (signal.aborted) return;
        ui.toast(t.tuningRestarted);
      } else {
        ui.toast(pendingRestart.size ? t.tuningSavedOnly : t.tuningSavedHot);
      }
    } catch (e) {
      if (signal.aborted) return;
      saveReport = confirmed.length ? fillTemplate(t.tuningConfirmed, { groups: confirmed.join(" / ") }) : t.tuningWriteFailed;
      ui.toast(e instanceof Error ? e.message : t.tuningWriteFailed, "bad");
    } finally {
      if (!signal.aborted) await readSnapshot(confirmed.length ? void 0 : submitted);
      saving = false;
      lock.dispose();
      if (!signal.aborted) syncUi();
    }
  }
  async function reloadSnapshot() {
    if (saving || signal.aborted) return;
    if (computeDiff().dirty) {
      ui.toast(t.tuningReloadDirty, "bad");
      return;
    }
    saving = true;
    const lock = ui.disable(reloadBtn, presetQuiet, presetDaily, presetTest);
    try {
      await readSnapshot();
    } finally {
      saving = false;
      lock.dispose();
      if (!signal.aborted) syncUi();
    }
  }
  async function readSnapshot(unconfirmed) {
    try {
      const next = await ctx.invoke("load", []);
      if (signal.aborted) return;
      const diff = computeDiff();
      const edits = new Set(groups.flatMap((g) => Object.keys(diff[g.key])));
      if (unconfirmed) {
        for (const field of coldFields) {
          if (field.read(baseline) !== field.read(unconfirmed) && field.read(next.cfg) === field.read(unconfirmed)) {
            pendingRestart.add(field.label);
          }
        }
      }
      snap = next;
      if (next.limitWindows) {
        limitWindows = next.limitWindows;
        limitWindowsClientMs = Date.now();
      }
      digestUnknown = false;
      digestingGroup = next.digestingGroup ?? "";
      baseline = cloneCfg(next.cfg);
      readbackFailed = false;
      const merged = cloneCfg(baseline);
      overlayEdits(merged, draft, edits);
      draft = merged;
      hydrateControlsFromDraft(true);
      if (digestingGroup) ensureDigestPoll();
    } catch {
      readbackFailed = true;
      if (!signal.aborted) ui.toast(t.tuningReadbackFailed, "bad");
    }
  }
  ctx.guardLeave(() => saving || computeDiff().dirty ? t.tuningLeaveGuard : null);
  renderGroupOverrides();
  syncUi();
  ensureQuotaTick();
  if (digestingGroup) ensureDigestPoll();
}

// webui/client.ts
function cloneStickerCfg(cfg) {
  return {
    enabled: cfg?.enabled === true,
    minTextGap: cfg?.minTextGap ?? 2,
    deliveryMode: cfg?.deliveryMode === "separate" ? "separate" : "inline",
    maxPerGroupPerDay: cfg?.maxPerGroupPerDay ?? 24,
    autoTag: {
      provider: cfg?.autoTag?.provider === "active" || cfg?.autoTag?.provider === "custom" ? cfg.autoTag.provider : "auto",
      apiBaseUrl: cfg?.autoTag?.apiBaseUrl ?? "",
      model: cfg?.autoTag?.model ?? "",
      batchSize: cfg?.autoTag?.batchSize ?? STICKER_TAG_BATCH.defaultSize
    },
    steal: {
      enabled: cfg?.steal?.enabled === true,
      maxCandidates: cfg?.steal?.maxCandidates ?? 300,
      minSeenToDownload: cfg?.steal?.minSeenToDownload ?? 2,
      maxPerGroupPerHour: cfg?.steal?.maxPerGroupPerHour ?? 6,
      maxPerDay: cfg?.steal?.maxPerDay ?? 40,
      maxStaticKb: cfg?.steal?.maxStaticKb ?? 512,
      maxGifKb: cfg?.steal?.maxGifKb ?? 2048,
      groups: cfg?.steal?.groups ?? "",
      autoPromoteMinSeen: cfg?.steal?.autoPromoteMinSeen ?? 0
    }
  };
}
function normIdList(raw) {
  return splitIdInput(raw).join(", ");
}
var stickerPanelId = 0;
async function mountStickers(ctx) {
  const { ui, signal } = ctx;
  const doc = ctx.root.ownerDocument;
  const state = {
    search: "",
    status: "all",
    tags: /* @__PURE__ */ new Set(),
    match: "all",
    folder: "",
    page: 0,
    expandCustom: false
  };
  let data = await ctx.invoke("list", [{}]);
  if (signal.aborted) return;
  const { t } = data;
  const moodSet = new Set(data.moods);
  const thumbMap = /* @__PURE__ */ new Map();
  const scopeOf = () => state.status === "candidate" || state.status === "blocked" || state.status === "trash" ? state.status : "library";
  const selections = {
    library: /* @__PURE__ */ new Map(),
    candidate: /* @__PURE__ */ new Map(),
    blocked: /* @__PURE__ */ new Map(),
    trash: /* @__PURE__ */ new Map()
  };
  let scope = "library";
  let selected = selections.library;
  let onlySelected = false;
  let anchor = "";
  let batchBusy = false;
  let ownedJob;
  let cfgBaseline = cloneStickerCfg(data.stickerCfg);
  let cfgDraft = cloneStickerCfg(data.stickerCfg);
  let cfgSaving = false;
  let loadGen = 0;
  let thumbGen = 0;
  let searchGen = 0;
  let busy = false;
  let activeDrawer;
  let editorDirty;
  const root = ui.h("div", "un-qqm-root");
  const numbers = integerFields(ctx, syncSettingsUi, t.tuningBadRange);
  const { numInput } = numbers;
  function fieldBox(label, control) {
    const box = ui.h("label", "un-qqm-field-box");
    box.append(ui.h("span", "un-qqm-field-label", label), control);
    return box;
  }
  function toggleRow(cb) {
    const row = ui.h("div", "un-qqm-toggle-row");
    row.append(cb.el);
    return row;
  }
  const headCard = ui.h("section", "un-qqm-card");
  const headBar = ui.h("div", "un-qqm-headbar");
  const titleGroup = ui.h("div", "un-qqm-title-group");
  const titleBadge = ui.h("span", "un-qqm-title-icon");
  titleBadge.append(svgIcon(doc, "nori-moon-frame", 16, "un-qqm-icon"));
  const titleEl = ui.h("h3", "un-qqm-title", t.stickersTitle);
  titleGroup.append(titleBadge, titleEl);
  const headActions = ui.h("div", "un-qqm-actions");
  const scanBtn = qqmBtn(ctx, t.stickersScan, "nori-open-folder", {
    variant: "primary",
    size: "sm",
    onClick: () => void runScan()
  });
  const aiTagBtn = qqmBtn(ctx, t.stickersAiTagBtn, "nori-star-lens", {
    size: "sm",
    onClick: () => void runAutoTagBatch()
  });
  const savedBatchCount = ui.h("span", "un-qqm-tabular");
  aiTagBtn.append(savedBatchCount);
  const aiStopBtn = qqmBtn(ctx, t.stickersAiTagStop, "nori-ink-cross", {
    variant: "danger",
    size: "sm",
    onClick: () => void stopAutoTag()
  });
  aiStopBtn.hidden = true;
  const refreshBtn = qqmBtn(ctx, t.stickersRefresh, "nori-petal-refresh", {
    size: "sm",
    onClick: () => void fetchList(state.page)
  });
  const pruneBtn = qqmBtn(ctx, t.stickersPrune, "nori-broom", {
    variant: "danger",
    size: "sm",
    onClick: () => void runPrune()
  });
  pruneBtn.hidden = true;
  const emptyTrashBtn = qqmBtn(ctx, t.stickersEmptyTrashBtn, "nori-broom", {
    variant: "danger",
    size: "sm",
    onClick: () => void runEmptyTrash()
  });
  emptyTrashBtn.hidden = true;
  const clearCandidatesBtn = qqmBtn(ctx, t.stickersClearCandidatesBtn, "nori-broom", {
    variant: "danger",
    size: "sm",
    onClick: () => void runClearCandidates()
  });
  clearCandidatesBtn.hidden = true;
  const manageBtn = qqmBtn(ctx, t.stickersManageLibrary, void 0, { size: "sm" });
  const tools = ui.h("div", "un-qqm-actions un-qqm-library-tools");
  disclosure(ctx, manageBtn, tools, (open) => {
    tools.hidden = !open;
  });
  headActions.append(manageBtn, refreshBtn, clearCandidatesBtn, emptyTrashBtn);
  headBar.append(titleGroup, headActions);
  const aiBanner = ui.h("div", "un-qqm-ai-banner");
  aiBanner.setAttribute("role", "status");
  aiBanner.setAttribute("aria-live", "polite");
  aiBanner.hidden = true;
  const aiBannerTop = ui.h("div", "un-qqm-ai-banner-top");
  const aiBannerIdent = ui.h("div", "un-qqm-ai-banner-ident");
  const aiPulseDot = ui.h("span", "un-qqm-pulse-dot");
  const aiBannerTitle = ui.h("strong", "un-qqm-ai-banner-title");
  const aiBannerText = ui.h("span", "un-qqm-ai-banner-text un-qqm-tabular");
  aiBannerIdent.append(aiPulseDot, aiBannerTitle, aiBannerText);
  aiBannerTop.append(aiBannerIdent, aiStopBtn);
  const aiTrack = ui.h("div", "un-qqm-progress-track");
  const aiFill = ui.h("div", "un-qqm-progress-fill");
  aiTrack.append(aiFill);
  aiBanner.append(aiBannerTop, aiTrack);
  const toolbar = ui.h("div", "un-qqm-toolbar");
  const searchBox = ui.h("div", "un-qqm-search-box");
  searchBox.append(svgIcon(doc, "nori-star-lens", 14, "un-qqm-icon un-qqm-search-ico"));
  const searchInput = ui.input({
    type: "search",
    placeholder: t.stickersSearchHint,
    onInput: () => {
      onlySelected = false;
      state.search = searchInput.value;
      const ticket = ++searchGen;
      ctx.timeout(() => {
        if (!signal.aborted && ticket === searchGen) void fetchList(0);
      }, 180);
    },
    onCommit: () => {
      searchGen++;
      state.search = searchInput.value;
      void fetchList(0);
    }
  });
  searchInput.setAttribute("aria-label", t.stickersSearchHint);
  searchBox.append(searchInput);
  const folderSelect = ui.select({
    cls: "un-qqm-folder-select",
    onChange: (val) => {
      onlySelected = false;
      state.folder = val;
      void fetchList(0);
    }
  });
  folderSelect.setAttribute("aria-label", t.stickersFolderAll);
  const folderManageBtn = qqmBtn(ctx, t.stickersFolderManage, "nori-mail-folder", {
    size: "sm",
    onClick: () => openFolderManager()
  });
  const statusSeg = ui.h("div", "un-qqm-seg");
  statusSeg.setAttribute("role", "group");
  statusSeg.setAttribute("aria-label", t.stickersStatusAll);
  const folderCaptionStrip = ui.h("div", "un-qqm-folder-caption");
  folderCaptionStrip.hidden = true;
  const folderCaptionText = ui.h("span", "un-qqm-folder-caption-text");
  const folderCaptionEdit = qqmBtn(ctx, t.stickersFolderEditDesc, "nori-pencil", {
    size: "sm",
    onClick: () => openFolderManager(state.folder)
  });
  folderCaptionStrip.append(folderCaptionText, folderCaptionEdit);
  const stealerStatsStrip = ui.h("div", "un-qqm-stealer-strip un-qqm-tabular");
  stealerStatsStrip.hidden = true;
  tools.append(scanBtn, aiTagBtn, folderManageBtn, pruneBtn);
  toolbar.append(searchBox, folderSelect, statusSeg);
  const report = ui.h("details", "un-qqm-report");
  const reportSummary = ui.h("summary");
  const reportList = ui.h("div", "un-qqm-results");
  const reportPager = ui.h("div", "un-qqm-actions");
  const reportPrev = qqmBtn(ctx, t.stickersPrevPage, void 0, { size: "sm", onClick: () => showReportPage(reportPage - 1) });
  const reportNext = qqmBtn(ctx, t.stickersNextPage, void 0, { size: "sm", onClick: () => showReportPage(reportPage + 1) });
  const reportPageLabel = ui.h("span", "un-qqm-tabular");
  reportPager.append(reportPrev, reportPageLabel, reportNext);
  report.append(reportSummary, reportList, reportPager);
  const aiHint = ui.h("p", "un-qqm-desc");
  const stdVisionBanner = ui.h("div", "un-qqm-compat-note");
  stdVisionBanner.hidden = true;
  const stdVisionText = ui.h("span");
  const stdVisionJumpBtn = qqmBtn(ctx, t.stickersConfigureVisionBtn, "nori-bloom-gear", {
    size: "sm",
    onClick: () => {
      settingsSheet.el.open = true;
      advFold.open = true;
      tagUrlInput.focus();
    }
  });
  stdVisionBanner.append(stdVisionText, stdVisionJumpBtn);
  const checkTask = qqmBtn(ctx, t.checkTask, "nori-petal-refresh", { onClick: () => {
    checkTask.hidden = true;
    startAiPoll();
  } });
  checkTask.hidden = true;
  headCard.append(headBar, tools, stdVisionBanner, aiHint, checkTask, aiBanner, report, toolbar, folderCaptionStrip, stealerStatsStrip);
  const settingsSheet = ui.foldSheet("stickers-settings", {
    title: t.tuningCardStickers,
    defaultOpen: false
  });
  const settingsH3 = settingsSheet.el.querySelector("summary > h3");
  if (settingsH3) {
    settingsH3.prepend(svgIcon(doc, "nori-smile", 15, "un-qqm-icon"));
    settingsH3.append(ui.pill(t.tuningHotTag, "on"));
  }
  const stickersEnabledCb = ui.checkbox(t.stickers, {
    checked: cfgDraft.enabled,
    onChange: (checked) => {
      cfgDraft.enabled = checked;
      syncSettingsUi();
    }
  });
  const deliverySeg = ui.segmented([
    { value: "inline", label: t.stickersDeliveryInline },
    { value: "separate", label: t.stickersDeliverySeparate }
  ], {
    value: cfgDraft.deliveryMode,
    size: "sm",
    onSelect: (v) => {
      cfgDraft.deliveryMode = v === "separate" ? "separate" : "inline";
      syncSettingsUi();
    }
  });
  const deliveryBlock = ui.h("div", "un-qqm-field-block");
  deliveryBlock.append(ui.h("div", "un-qqm-field-label", t.stickersDeliveryMode), deliverySeg.el);
  const maxDayInput = numInput(cfgDraft.maxPerGroupPerDay, 0, 200, (v) => {
    cfgDraft.maxPerGroupPerDay = v;
    syncSettingsUi();
  });
  const primaryGrid = ui.h("div", "un-qqm-form-grid-2");
  const maxDayField = fieldBox(t.stickersMaxPerDay, maxDayInput);
  maxDayField.append(ui.h("span", "un-qqm-desc", t.stickersMaxPerDayHint));
  primaryGrid.append(deliveryBlock, maxDayField);
  const gapBlock = ui.h("div", "un-qqm-field-block");
  gapBlock.append(ui.h("div", "un-qqm-field-label", t.stickersMinTextGap));
  const gapSeg = ui.h("div", "un-qqm-seg un-qqm-gap-seg");
  const gapBtns = /* @__PURE__ */ new Map();
  for (let n = 0; n <= 5; n++) {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "un-qqm-seg-btn un-qqm-tabular";
    b.textContent = String(n);
    b.addEventListener("click", () => {
      cfgDraft.minTextGap = n;
      syncSettingsUi();
    }, { signal });
    gapBtns.set(n, b);
    gapSeg.append(b);
  }
  gapBlock.append(gapSeg);
  const advKey = "adv:stickers-panel";
  const advFold = doc.createElement("details");
  advFold.className = "un-qqm-adv-fold";
  advFold.open = ctx.memo.get(advKey, false);
  const advSummary = doc.createElement("summary");
  const advNote = ui.h("span", "un-qqm-adv-note un-qqm-tabular");
  advSummary.append(
    ui.h("span", "un-qqm-adv-tag", t.tuningAdvBadge),
    ui.h("span", "un-qqm-adv-title", t.tuningAdvStickers),
    advNote
  );
  const advBody = ui.h("div", "un-qqm-adv-body");
  advFold.append(advSummary, advBody);
  advFold.addEventListener("toggle", () => {
    ctx.memo.set(advKey, advFold.open);
  }, { signal });
  const tagBatchField = ui.h("label", "un-qqm-tag-batch un-qqm-field-label");
  const tagBatchInput = ui.h("input");
  tagBatchInput.type = "range";
  tagBatchInput.min = String(STICKER_TAG_BATCH.min);
  tagBatchInput.max = String(STICKER_TAG_BATCH.max);
  tagBatchInput.step = "1";
  tagBatchInput.value = String(cfgDraft.autoTag.batchSize);
  tagBatchInput.id = `un-qqm-tag-batch-${++stickerPanelId}`;
  tagBatchField.htmlFor = tagBatchInput.id;
  const tagBatchCount = ui.h("span", "un-qqm-tabular");
  tagBatchCount.setAttribute("aria-hidden", "true");
  const tagBatchHint = ui.h("p", "un-qqm-desc", t.stickersAutoTagBatchSizeHint);
  tagBatchHint.id = `${tagBatchInput.id}-hint`;
  tagBatchInput.setAttribute("aria-describedby", tagBatchHint.id);
  tagBatchField.append(ui.h("span", null, t.stickersAutoTagBatchSize), tagBatchInput, tagBatchCount);
  tagBatchInput.addEventListener("input", () => {
    cfgDraft.autoTag.batchSize = tagBatchInput.valueAsNumber;
    syncSettingsUi();
  }, { signal });
  const tagProviderSeg = ui.segmented([
    { value: "auto", label: t.stickersAutoTagProviderAuto },
    { value: "active", label: t.stickersAutoTagProviderActive },
    { value: "custom", label: t.stickersAutoTagProviderCustom }
  ], {
    value: cfgDraft.autoTag.provider,
    size: "sm",
    onSelect: (v) => {
      cfgDraft.autoTag.provider = v === "active" || v === "custom" ? v : "auto";
      syncSettingsUi();
    }
  });
  const tagUrlInput = ui.input({
    value: cfgDraft.autoTag.apiBaseUrl,
    cls: "mono",
    placeholder: "https://api.siliconflow.cn/v1",
    onInput: () => {
      cfgDraft.autoTag.apiBaseUrl = tagUrlInput.value;
      syncSettingsUi();
    }
  });
  const tagModelInput = ui.input({
    value: cfgDraft.autoTag.model,
    cls: "mono",
    placeholder: "Qwen/Qwen2.5-VL-7B-Instruct",
    onInput: () => {
      cfgDraft.autoTag.model = tagModelInput.value;
      syncSettingsUi();
    }
  });
  const tagVisionKeyInput = ui.input({
    type: "password",
    value: "",
    cls: "mono",
    placeholder: data.hasVisionKey ? t.stickersVisionKeySavedPlaceholder : t.stickersVisionKeyEmptyPlaceholder,
    onInput: () => {
      syncSettingsUi();
    }
  });
  tagVisionKeyInput.autocomplete = "new-password";
  const clearVisionKeyBtn = qqmBtn(ctx, t.stickersVisionKeyClear, "nori-ink-cross", {
    size: "sm",
    onClick: () => {
      void runClearVisionKey();
    }
  });
  const tagActiveWarn = ui.h("p", "un-qqm-compat-note", t.stickersStandardActiveWarn);
  tagActiveWarn.hidden = true;
  const tagKeyHintEl = ui.h("p", "un-qqm-desc");
  const tagKeyActionRow = ui.h("div", "un-qqm-custom-input-row");
  tagKeyActionRow.append(tagVisionKeyInput, clearVisionKeyBtn);
  const autoTagBlock = ui.h("div", "un-qqm-field-block");
  const autoTagGrid = ui.h("div", "un-qqm-form-grid");
  autoTagGrid.append(
    fieldBox(t.stickersAutoTagUrl, tagUrlInput),
    fieldBox(t.stickersAutoTagModel, tagModelInput)
  );
  autoTagBlock.append(
    ui.h("div", "un-qqm-field-label", t.stickersAutoTagProvider),
    tagProviderSeg.el,
    tagActiveWarn,
    tagBatchField,
    tagBatchHint,
    autoTagGrid,
    fieldBox(t.stickersAutoTagKeyLabel, tagKeyActionRow),
    tagKeyHintEl
  );
  const stealEnabledCb = ui.checkbox(t.stickersStealEnabled, {
    checked: cfgDraft.steal.enabled,
    onChange: (checked) => {
      cfgDraft.steal.enabled = checked;
      if (!checked && needGroup()) {
        cfgDraft.steal.groups = cfgBaseline.steal.groups;
        collection.value = splitIdInput(cfgDraft.steal.groups).length ? "some" : "all";
      }
      syncSettingsUi();
    }
  });
  const stealMinSeenInput = numInput(cfgDraft.steal.minSeenToDownload, 1, 10, (v) => {
    cfgDraft.steal.minSeenToDownload = v;
    syncSettingsUi();
  });
  const stealMaxGroupHrInput = numInput(cfgDraft.steal.maxPerGroupPerHour, 1, 60, (v) => {
    cfgDraft.steal.maxPerGroupPerHour = v;
    syncSettingsUi();
  });
  const stealMaxDayInput = numInput(cfgDraft.steal.maxPerDay, 5, 300, (v) => {
    cfgDraft.steal.maxPerDay = v;
    syncSettingsUi();
  });
  const stealMaxStaticKbInput = numInput(cfgDraft.steal.maxStaticKb, 64, 2048, (v) => {
    cfgDraft.steal.maxStaticKb = v;
    syncSettingsUi();
  });
  const stealMaxGifKbInput = numInput(cfgDraft.steal.maxGifKb, 64, 2048, (v) => {
    cfgDraft.steal.maxGifKb = v;
    syncSettingsUi();
  });
  const stealCapInput = numInput(cfgDraft.steal.maxCandidates, 20, 500, (v) => {
    cfgDraft.steal.maxCandidates = v;
    syncSettingsUi();
  });
  const stealPromoteInput = numInput(cfgDraft.steal.autoPromoteMinSeen, 0, 20, (v) => {
    cfgDraft.steal.autoPromoteMinSeen = v;
    syncSettingsUi();
  }, (v) => v === 1 ? t.stickersStealAutoPromoteHint : "");
  const stealGroupsBlock = ui.h("div", "un-qqm-field-block");
  stealGroupsBlock.append(ui.h("div", "un-qqm-field-label", t.stickersStealGroups));
  const stealGroupFilter = createGroupFilter(ctx, t, () => renderStealGroups());
  const stealGroupCloud = ui.h("div", "un-qqm-group-pick");
  const collection = ui.h("select", "field");
  collection.setAttribute("aria-label", t.stickersStealGroups);
  for (const [key, title] of [["all", t.pickAllListening], ["some", t.pickSpecific]]) {
    const option = ui.h("option", null, title);
    option.value = key;
    collection.append(option);
  }
  collection.value = splitIdInput(cfgDraft.steal.groups).length ? "some" : "all";
  collection.onchange = () => {
    cfgDraft.steal.groups = collection.value === "all" ? "" : cfgBaseline.steal.groups;
    syncSettingsUi();
  };
  const needGroup = () => collection.value === "some" && !splitIdInput(cfgDraft.steal.groups).length;
  stealGroupsBlock.append(collection, stealGroupFilter.bar, stealGroupCloud);
  const stealBlock = ui.h("div", "un-qqm-field-block un-qqm-peer-block");
  const stealPromoteBox = fieldBox(t.stickersStealAutoPromote, stealPromoteInput);
  const stealPromoteVisionHint = ui.h("span", "un-qqm-desc", t.stickersAutoPromoteNeedVision);
  stealPromoteVisionHint.hidden = true;
  stealPromoteBox.append(stealPromoteVisionHint);
  const stealGrid = ui.h("div", "un-qqm-form-grid");
  stealGrid.append(
    fieldBox(t.stickersStealMinSeen, stealMinSeenInput),
    fieldBox(t.stickersStealMaxGroupHour, stealMaxGroupHrInput),
    fieldBox(t.stickersStealMaxDay, stealMaxDayInput),
    fieldBox(t.stickersStealMaxStaticKb, stealMaxStaticKbInput),
    fieldBox(t.stickersStealMaxGifKb, stealMaxGifKbInput),
    fieldBox(t.stickersStealMaxCandidates, stealCapInput),
    stealPromoteBox
  );
  stealBlock.append(
    toggleRow(stealEnabledCb),
    ui.h("p", "un-qqm-desc", t.stickersStealEnabledHint),
    stealGrid,
    stealGroupsBlock
  );
  advBody.append(autoTagBlock, stealBlock);
  const cfgSaveBar = ui.h("div", "un-qqm-inline-savebar");
  const cfgSaveStatus = ui.h("span", "un-qqm-save-status");
  cfgSaveStatus.setAttribute("role", "status");
  const cfgSaveBtns = ui.h("div", "un-qqm-actions");
  const cfgDiscardBtn = qqmBtn(ctx, t.tuningDiscard, void 0, {
    size: "sm",
    onClick: () => {
      cfgDraft = cloneStickerCfg(cfgBaseline);
      tagVisionKeyInput.value = "";
      hydrateSettingsControls();
      syncSettingsUi();
    }
  });
  const cfgSaveBtn = qqmBtn(ctx, t.tuningSaveHot, "nori-bloom-check", {
    variant: "primary",
    size: "sm",
    onClick: () => {
      void submitSettingsSave();
    }
  });
  cfgSaveBtns.append(cfgDiscardBtn, cfgSaveBtn);
  cfgSaveBar.append(cfgSaveStatus, cfgSaveBtns);
  const settingsSubStack = ui.h("div", "un-qqm-sub-stack");
  settingsSubStack.append(primaryGrid, gapBlock, advFold);
  settingsSheet.body.append(toggleRow(stickersEnabledCb), settingsSubStack, cfgSaveBar);
  function computeSettingsDiff() {
    const patch = {};
    if (cfgDraft.enabled !== cfgBaseline.enabled) patch["worlds.qqmote.stickers.enabled"] = cfgDraft.enabled;
    if (cfgDraft.minTextGap !== cfgBaseline.minTextGap) patch["worlds.qqmote.stickers.minTextGap"] = cfgDraft.minTextGap;
    if (cfgDraft.deliveryMode !== cfgBaseline.deliveryMode) patch["worlds.qqmote.stickers.deliveryMode"] = cfgDraft.deliveryMode;
    if (cfgDraft.maxPerGroupPerDay !== cfgBaseline.maxPerGroupPerDay) {
      patch["worlds.qqmote.stickers.maxPerGroupPerDay"] = cfgDraft.maxPerGroupPerDay;
    }
    if (cfgDraft.autoTag.provider !== cfgBaseline.autoTag.provider) {
      patch["worlds.qqmote.stickers.autoTag.provider"] = cfgDraft.autoTag.provider;
    }
    if (cfgDraft.autoTag.apiBaseUrl.trim() !== cfgBaseline.autoTag.apiBaseUrl.trim()) {
      patch["worlds.qqmote.stickers.autoTag.apiBaseUrl"] = cfgDraft.autoTag.apiBaseUrl.trim();
    }
    if (cfgDraft.autoTag.model.trim() !== cfgBaseline.autoTag.model.trim()) {
      patch["worlds.qqmote.stickers.autoTag.model"] = cfgDraft.autoTag.model.trim();
    }
    if (cfgDraft.autoTag.batchSize !== cfgBaseline.autoTag.batchSize) {
      patch["worlds.qqmote.stickers.autoTag.batchSize"] = cfgDraft.autoTag.batchSize;
    }
    if (cfgDraft.steal.enabled !== cfgBaseline.steal.enabled) {
      patch["worlds.qqmote.stickers.steal.enabled"] = cfgDraft.steal.enabled;
    }
    if (cfgDraft.steal.maxCandidates !== cfgBaseline.steal.maxCandidates) {
      patch["worlds.qqmote.stickers.steal.maxCandidates"] = cfgDraft.steal.maxCandidates;
    }
    if (cfgDraft.steal.minSeenToDownload !== cfgBaseline.steal.minSeenToDownload) {
      patch["worlds.qqmote.stickers.steal.minSeenToDownload"] = cfgDraft.steal.minSeenToDownload;
    }
    if (cfgDraft.steal.maxPerGroupPerHour !== cfgBaseline.steal.maxPerGroupPerHour) {
      patch["worlds.qqmote.stickers.steal.maxPerGroupPerHour"] = cfgDraft.steal.maxPerGroupPerHour;
    }
    if (cfgDraft.steal.maxPerDay !== cfgBaseline.steal.maxPerDay) {
      patch["worlds.qqmote.stickers.steal.maxPerDay"] = cfgDraft.steal.maxPerDay;
    }
    if (cfgDraft.steal.maxStaticKb !== cfgBaseline.steal.maxStaticKb) {
      patch["worlds.qqmote.stickers.steal.maxStaticKb"] = cfgDraft.steal.maxStaticKb;
    }
    if (cfgDraft.steal.maxGifKb !== cfgBaseline.steal.maxGifKb) {
      patch["worlds.qqmote.stickers.steal.maxGifKb"] = cfgDraft.steal.maxGifKb;
    }
    const sgNew = normIdList(cfgDraft.steal.groups);
    const sgOld = normIdList(cfgBaseline.steal.groups);
    if (sgNew !== sgOld) patch["worlds.qqmote.stickers.steal.groups"] = sgNew;
    if (cfgDraft.steal.autoPromoteMinSeen !== cfgBaseline.steal.autoPromoteMinSeen) {
      patch["worlds.qqmote.stickers.steal.autoPromoteMinSeen"] = cfgDraft.steal.autoPromoteMinSeen;
    }
    return patch;
  }
  function hydrateSettingsControls() {
    collection.value = splitIdInput(cfgDraft.steal.groups).length ? "some" : "all";
    stickersEnabledCb.setChecked(cfgDraft.enabled);
    deliverySeg.setValue(cfgDraft.deliveryMode);
    maxDayInput.value = String(cfgDraft.maxPerGroupPerDay);
    tagProviderSeg.setValue(cfgDraft.autoTag.provider);
    tagUrlInput.value = cfgDraft.autoTag.apiBaseUrl;
    tagModelInput.value = cfgDraft.autoTag.model;
    tagBatchInput.value = String(cfgDraft.autoTag.batchSize);
    stealEnabledCb.setChecked(cfgDraft.steal.enabled);
    stealMinSeenInput.value = String(cfgDraft.steal.minSeenToDownload);
    stealMaxGroupHrInput.value = String(cfgDraft.steal.maxPerGroupPerHour);
    stealMaxDayInput.value = String(cfgDraft.steal.maxPerDay);
    stealMaxStaticKbInput.value = String(cfgDraft.steal.maxStaticKb);
    stealMaxGifKbInput.value = String(cfgDraft.steal.maxGifKb);
    stealCapInput.value = String(cfgDraft.steal.maxCandidates);
    stealPromoteInput.value = String(cfgDraft.steal.autoPromoteMinSeen);
  }
  function renderStealGroups() {
    collection.disabled = !cfgDraft.steal.enabled;
    stealGroupCloud.hidden = !cfgDraft.steal.enabled || collection.value === "all";
    if (stealGroupCloud.hidden) {
      stealGroupFilter.bar.hidden = true;
      return;
    }
    const groups = data.groups ?? [];
    const picked = new Set(splitIdInput(cfgDraft.steal.groups));
    if (!groups.length) {
      stealGroupFilter.bar.hidden = true;
      stealGroupCloud.classList.remove("is-scroll");
      stealGroupCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningAmbientGroupsEmpty));
      return;
    }
    const { items, large } = stealGroupFilter.apply(groups, picked);
    stealGroupCloud.classList.toggle("is-scroll", large);
    if (!items.length) {
      stealGroupCloud.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.tuningGroupNoMatch));
      return;
    }
    const saved = new Set(splitIdInput(cfgBaseline.steal.groups));
    replaceChoices(stealGroupCloud, ...items.map((g) => groupCheck(ctx, t, g, picked.has(g.id), saved.has(g.id), () => {
      const next = new Set(splitIdInput(cfgDraft.steal.groups));
      if (next.has(g.id)) next.delete(g.id);
      else next.add(g.id);
      cfgDraft.steal.groups = [...next].join(", ");
      syncSettingsUi();
    })));
  }
  function syncSettingsUi() {
    const deliveryLabel = cfgDraft.deliveryMode === "separate" ? t.stickersDeliverySeparate : t.stickersDeliveryInline;
    const tagProvLabel = cfgDraft.autoTag.provider === "custom" ? t.stickersAutoTagProviderCustom : cfgDraft.autoTag.provider === "active" ? t.stickersAutoTagProviderActive : t.stickersAutoTagProviderAuto;
    const stealLabel = cfgDraft.steal.enabled ? t.tuningOn : t.tuningOff;
    const send = cfgDraft.enabled ? fillTemplate(t.tuningNoteStickersOn, { delivery: deliveryLabel, gap: cfgDraft.minTextGap }) : t.tuningOff;
    const region = collection.value === "all" ? t.pickAllListening : `${t.pickSpecific} ${splitIdInput(cfgDraft.steal.groups).length}`;
    settingsSheet.note.textContent = [settingsDirty() ? t.pending : "", `${t.sendLabel} ${send}`, `${t.stickersStealShort} ${stealLabel}`, cfgDraft.steal.enabled ? region : ""].filter(Boolean).join(" \xB7 ");
    advNote.textContent = fillTemplate(t.tuningAdvStickersNote, { provider: tagProvLabel, steal: stealLabel });
    savedBatchCount.textContent = fillTemplate(t.stickersAutoTagBatchValue, { count: cfgBaseline.autoTag.batchSize });
    const batchText = fillTemplate(t.stickersAutoTagBatchValue, { count: cfgDraft.autoTag.batchSize });
    tagBatchCount.textContent = batchText;
    tagBatchInput.setAttribute("aria-valuetext", batchText);
    tagKeyHintEl.textContent = fillTemplate(t.stickersAutoTagKeyHint, {
      state: data.hasVisionKey ? t.connTokenSet : t.connTokenUnset
    });
    tagVisionKeyInput.placeholder = data.hasVisionKey ? t.stickersVisionKeySavedPlaceholder : t.stickersVisionKeyEmptyPlaceholder;
    clearVisionKeyBtn.hidden = !data.hasVisionKey;
    const isStandard = data.mode === "standard";
    const activeProviderBtn = tagProviderSeg.el.querySelectorAll("button")[1];
    if (activeProviderBtn) {
      activeProviderBtn.disabled = isStandard;
      activeProviderBtn.title = isStandard ? t.stickersStandardActiveDisabledTip : "";
    }
    tagActiveWarn.hidden = !(isStandard && cfgDraft.autoTag.provider === "active");
    const hasDraftCustomVision = Boolean(
      cfgDraft.autoTag.apiBaseUrl.trim() && cfgDraft.autoTag.model.trim() && cfgDraft.autoTag.provider !== "active"
    );
    const promoteBlockedByVision = isStandard && !hasDraftCustomVision && data.autoTagAvailable === false;
    for (const input of [
      stealMinSeenInput,
      stealMaxGroupHrInput,
      stealMaxDayInput,
      stealMaxStaticKbInput,
      stealMaxGifKbInput,
      stealCapInput
    ]) {
      input.disabled = !cfgDraft.steal.enabled;
    }
    stealPromoteInput.disabled = !cfgDraft.steal.enabled || promoteBlockedByVision;
    stealPromoteVisionHint.hidden = !promoteBlockedByVision;
    settingsSubStack.classList.toggle("is-muted", !cfgDraft.enabled);
    for (const [n, btn] of gapBtns) {
      btn.classList.toggle("is-active", cfgDraft.minTextGap === n);
      btn.setAttribute("aria-pressed", String(cfgDraft.minTextGap === n));
    }
    renderStealGroups();
    const dirty = settingsDirty();
    cfgSaveBar.classList.toggle("is-dirty", dirty);
    cfgDiscardBtn.hidden = !dirty;
    cfgSaveBtn.disabled = cfgSaving || !dirty || needGroup();
    cfgDiscardBtn.disabled = cfgSaving;
    cfgSaveStatus.textContent = needGroup() ? t.pickRequired : dirty ? t.tuningDirtyHot : t.tuningClean;
  }
  function settingsDirty() {
    return needGroup() || !!numbers.invalid() || !!tagVisionKeyInput.value.trim() || Object.keys(computeSettingsDiff()).length > 0;
  }
  function validateSettings() {
    if (needGroup()) return t.pickRequired;
    const inRange = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
    if (!inRange(cfgDraft.maxPerGroupPerDay, 0, 200) || !isStickerTagBatchSize(cfgDraft.autoTag.batchSize) || !inRange(cfgDraft.steal.maxCandidates, 20, 500) || !inRange(cfgDraft.steal.minSeenToDownload, 1, 10) || !inRange(cfgDraft.steal.maxPerGroupPerHour, 1, 60) || !inRange(cfgDraft.steal.maxPerDay, 5, 300) || !inRange(cfgDraft.steal.maxStaticKb, 64, 2048) || !inRange(cfgDraft.steal.maxGifKb, 64, 2048) || cfgDraft.steal.autoPromoteMinSeen !== 0 && !inRange(cfgDraft.steal.autoPromoteMinSeen, 2, 20)) {
      return t.tuningBadRange;
    }
    if (cfgDraft.autoTag.apiBaseUrl.trim() && !isAllowedRemoteUrl(cfgDraft.autoTag.apiBaseUrl)) {
      return t.tuningVisionBadUrl;
    }
    return null;
  }
  async function runClearVisionKey() {
    if (!data.hasVisionKey || cfgSaving || signal.aborted) return;
    cfgSaving = true;
    const lock = ui.disable(clearVisionKeyBtn, cfgSaveBtn, cfgDiscardBtn, tagVisionKeyInput);
    try {
      await ctx.invoke("saveVisionKey", [{ clear: true }]);
      if (signal.aborted) return;
      tagVisionKeyInput.value = "";
      data.hasVisionKey = false;
      ui.toast(t.stickersVisionKeyCleared);
      await fetchList(state.page);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
    } finally {
      cfgSaving = false;
      lock.dispose();
      syncSettingsUi();
    }
  }
  async function submitSettingsSave() {
    if (cfgSaving || signal.aborted || !numbers.validate()) return;
    const err = validateSettings();
    if (err) {
      ui.toast(err, "bad");
      return;
    }
    const patch = computeSettingsDiff();
    const draftVisionKey = tagVisionKeyInput.value.trim();
    if (!Object.keys(patch).length && !draftVisionKey) return;
    const submitted = cloneStickerCfg(cfgDraft);
    cfgSaving = true;
    const lock = ui.disable(cfgSaveBtn, cfgDiscardBtn, clearVisionKeyBtn, tagVisionKeyInput);
    try {
      if (draftVisionKey) {
        await ctx.invoke("saveVisionKey", [{ key: draftVisionKey }]);
        if (signal.aborted) return;
        tagVisionKeyInput.value = "";
        data.hasVisionKey = true;
      }
      if (Object.keys(patch).length) {
        await ctx.setConfig("world:qqmote", patch);
        if (signal.aborted) return;
        cfgBaseline = submitted;
      }
      ui.toast(t.tuningSavedHot);
      await fetchList(state.page);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
    } finally {
      cfgSaving = false;
      lock.dispose();
      syncSettingsUi();
    }
  }
  const filterCard = ui.foldSheet("stickers-tags", { title: t.stickersFilterTags, defaultOpen: false });
  filterCard.el.classList.add("un-qqm-tag-filter");
  const moodGroup = ui.h("div", "un-qqm-tag-group");
  const customGroup = ui.h("div", "un-qqm-tag-group");
  filterCard.body.append(moodGroup, customGroup);
  const galleryCard = ui.h("section", "un-qqm-card");
  const gridHost = ui.h("div");
  gridHost.dataset.choiceList = "";
  const pager = ui.h("div", "un-qqm-pager");
  const pageInfo = ui.h("span", "un-qqm-chip un-qqm-tabular");
  const pageBtns = ui.h("div", "un-qqm-actions");
  const prevBtn = qqmBtn(ctx, t.stickersPrevPage, void 0, {
    size: "sm",
    onClick: () => {
      if (data.page > 0) void fetchList(data.page - 1);
    }
  });
  const nextBtn = qqmBtn(ctx, t.stickersNextPage, void 0, {
    size: "sm",
    onClick: () => {
      if (data.page + 1 < data.pages) void fetchList(data.page + 1);
    }
  });
  pageBtns.append(prevBtn, nextBtn);
  pager.append(pageInfo, pageBtns);
  const selectBar = ui.h("div", "un-qqm-actions un-qqm-select-bar");
  const pageLabel = ui.h("label", "un-qqm-check");
  const pageCheck = ui.h("input");
  pageCheck.type = "checkbox";
  pageCheck.addEventListener("change", () => choose(data.items.map((i) => i.file), pageCheck.checked), { signal });
  pageLabel.append(pageCheck, t.batchPage);
  const allMatches = qqmBtn(ctx, "", void 0, { size: "sm", onClick: () => choose(data.matches, true) });
  const countLabel = ui.h("strong", "un-qqm-tabular");
  countLabel.setAttribute("role", "status");
  const review = qqmBtn(ctx, "", void 0, { size: "sm", onClick: () => {
    onlySelected = !onlySelected;
    void fetchList(0);
  } });
  const deselect = qqmBtn(ctx, t.batchNone, void 0, { size: "sm", onClick: () => choose([...selected.keys()], false) });
  const folderTarget = ui.select({ cls: "un-qqm-batch-folder" });
  folderTarget.setAttribute("aria-label", t.stickersFolderField);
  const labels = {
    move: t.batchMove,
    tag: t.batchTag,
    clear: t.batchClear,
    promote: t.stickersPromoteBtn,
    disable: t.batchDisable,
    enable: t.stickersRestoreBtn,
    restore: t.stickersRestoreBtn,
    delete: t.batchDelete
  };
  const operations = {
    library: ["move", "tag", "clear"],
    candidate: ["promote", "tag", "disable"],
    blocked: ["enable"],
    trash: ["restore", "delete"]
  };
  const buttons = Object.keys(labels).map((action) => {
    const btn = qqmBtn(ctx, labels[action], void 0, {
      size: "sm",
      variant: action === "delete" || action === "clear" ? "danger" : "default",
      onClick: () => void (action === "tag" ? runAutoTagBatch() : applyBatch(action))
    });
    return { action, btn };
  });
  selectBar.append(pageLabel, allMatches, countLabel, review, deselect, folderTarget, ...buttons.map((b) => b.btn));
  galleryCard.append(selectBar, gridHost, pager);
  function choose(files, checked) {
    if (batchBusy || aiStarting || data.autoTagStatus?.running) return;
    const hashes = new Map(data.members.map(([file, sha]) => [file, sha]));
    for (const file of files) {
      const hash = hashes.get(file);
      if (checked && hash) selected.set(file, hash);
      else selected.delete(file);
    }
    if (onlySelected && !checked) {
      if (!selected.size) onlySelected = false;
      void fetchList(state.page);
    }
    syncSelection();
  }
  function syncSelection() {
    const locked = batchBusy || aiStarting || !!data.autoTagStatus?.running;
    const n = selected.size;
    const checked = data.items.filter((i) => selected.has(i.file)).length;
    pageCheck.checked = !!checked && checked === data.items.length;
    pageCheck.indeterminate = checked > 0 && !pageCheck.checked;
    pageCheck.disabled = locked || !data.items.length;
    allMatches.textContent = fillTemplate(t.batchAll, { count: data.filtered });
    allMatches.hidden = onlySelected || data.pages <= 1;
    allMatches.disabled = locked || data.matches.every((f) => selected.has(f));
    countLabel.textContent = n ? fillTemplate(t.batchCount, { count: n }) : "";
    countLabel.hidden = deselect.hidden = review.hidden = !n;
    review.textContent = onlySelected ? t.batchBack : t.batchOnly;
    deselect.disabled = locked;
    folderTarget.hidden = !n || scope !== "library" && scope !== "candidate";
    folderTarget.disabled = locked;
    aiTagBtn.hidden = !!n || !!data.autoTagStatus?.running;
    for (const { action, btn } of buttons) {
      btn.hidden = !n || !operations[scope].includes(action);
      btn.disabled = locked || action === "tag" && data.autoTagAvailable === false;
      if (action === "tag") btn.title = data.autoTagReason || "";
    }
    for (const input of gridHost.querySelectorAll(".un-qqm-pick input")) {
      input.checked = selected.has(input.value);
      input.disabled = locked;
    }
  }
  async function applyBatch(action) {
    if (!selected.size || busy || batchBusy || aiStarting || data.autoTagStatus?.running) return;
    const files = [...selected.keys()];
    const target = folderTarget.value;
    const revision = data.revision;
    const selection = selected;
    const title = labels[action];
    const wording = action === "clear" ? t.batchClearConfirm : action === "delete" ? t.batchDeleteConfirm : t.batchConfirm;
    batchBusy = true;
    try {
      if (action !== "move" && action !== "promote" && !await confirmChange(ctx, {
        title,
        danger: action === "clear" || action === "delete",
        body: fillTemplate(wording, { count: files.length, action: title })
      })) return;
      if (signal.aborted) return;
      syncSelection();
      const res = await ctx.invoke("batch", [revision, action, files, target]);
      if (signal.aborted) return;
      const failed = res.failed ?? 0;
      if (!failed) selection.clear();
      ui.toast(fillTemplate(t.batchDone, { count: files.length - failed, failed }), failed ? "bad" : "ok");
      await fetchList(state.page);
    } catch (err) {
      if (!signal.aborted) {
        ui.toast(err instanceof Error ? err.message : t.stickersLoadError, "bad");
        await fetchList(state.page);
      }
    } finally {
      batchBusy = false;
      if (!signal.aborted) syncSelection();
    }
  }
  const retryList = qqmBtn(ctx, t.stickersLoadError + " \xB7 " + t.stickersRefresh, "nori-petal-refresh", { onClick: () => void fetchList(state.page) });
  retryList.hidden = true;
  root.append(headCard, settingsSheet.el, filterCard.el, retryList, galleryCard);
  ctx.root.append(root);
  function makeChip(text, tone) {
    const el = ui.h("span", "un-qqm-chip un-qqm-tabular", text);
    if (tone) el.dataset.tone = tone;
    return el;
  }
  function hasActiveFilters() {
    return state.tags.size > 0 || state.status !== "all" || state.folder !== "" || state.search.trim().length > 0;
  }
  function clearFilters() {
    onlySelected = false;
    state.tags.clear();
    state.status = "all";
    state.folder = "";
    state.search = "";
    searchInput.value = "";
    void fetchList(0);
  }
  const listing = () => JSON.stringify([state.status, state.folder, state.search, [...state.tags], state.match, state.page, onlySelected]);
  let loadedListing = listing();
  async function fetchList(page) {
    const req = ++loadGen;
    const focus = doc.activeElement;
    const choice = focus instanceof HTMLElement && galleryCard.contains(focus) ? focus.dataset.choice : void 0;
    const index = choice ? Array.from(gridHost.querySelectorAll("[data-choice]")).indexOf(focus) : -1;
    galleryCard.inert = true;
    galleryCard.setAttribute("aria-busy", "true");
    clearCandidatesBtn.disabled = emptyTrashBtn.disabled = pruneBtn.disabled = true;
    const nextScope = scopeOf();
    if (scope !== nextScope || !selections[nextScope].size) onlySelected = false;
    state.page = Math.max(0, page);
    const requested = listing();
    try {
      const nextData = await ctx.invoke("list", [{
        ...onlySelected ? { selectedOnly: [...selected.keys()] } : {},
        search: state.search.trim(),
        status: state.status,
        tags: [...state.tags],
        match: state.match,
        folder: state.folder,
        page: state.page
      }]);
      if (signal.aborted || req !== loadGen) return;
      const hadDirtySettings = settingsDirty();
      scope = nextScope;
      selected = selections[scope];
      const hashes = new Map(nextData.members.map(([file, sha]) => [file, sha]));
      let changed = false;
      for (const [file, sha] of selected) {
        if (hashes.get(file) !== sha) {
          selected.delete(file);
          if (hashes.has(file)) changed = true;
        }
      }
      if (changed) ui.toast(t.batchChanged, "bad");
      if (onlySelected && (!selected.size || changed)) return void fetchList(0);
      if (!nextData.matches.includes(anchor)) anchor = "";
      const restore = requested === loadedListing ? rememberReadingPosition(gridHost) : void 0;
      data = nextData;
      loadedListing = requested;
      if (nextData.stickerCfg) {
        cfgBaseline = cloneStickerCfg(nextData.stickerCfg);
        if (!hadDirtySettings) {
          cfgDraft = cloneStickerCfg(nextData.stickerCfg);
          hydrateSettingsControls();
        }
      }
      state.page = data.page;
      render();
      galleryCard.inert = false;
      galleryCard.removeAttribute("aria-busy");
      if (choice && doc.activeElement === doc.body) {
        const choices = Array.from(gridHost.querySelectorAll("[data-choice]"));
        const target = choices.find((n) => n.dataset.choice === choice) ?? choices[Math.min(index, choices.length - 1)] ?? statusSeg.querySelector("[aria-pressed=true]");
        target?.focus({ preventScroll: true });
        if (!choices.length) target?.scrollIntoView({ block: "nearest" });
      }
      restore?.();
      retryList.hidden = true;
      clearCandidatesBtn.disabled = emptyTrashBtn.disabled = pruneBtn.disabled = false;
      void hydrateThumbs();
    } catch (e) {
      if (!signal.aborted && req === loadGen) {
        retryList.hidden = false;
        galleryCard.removeAttribute("aria-busy");
        if (doc.activeElement === doc.body) retryList.focus();
        ui.toast(e instanceof Error ? e.message : t.stickersLoadError, "bad");
      }
    }
  }
  async function hydrateThumbs() {
    const req = ++thumbGen;
    const needed = data.items.filter((item) => !item.missing && !thumbMap.has(item.sha256)).map((item) => item.file);
    if (!needed.length) return;
    try {
      const batch = await ctx.invoke("thumbs", [needed]);
      if (signal.aborted || req !== thumbGen) return;
      let changed = false;
      for (const item of data.items) {
        const url = batch[item.file];
        if (url && !thumbMap.has(item.sha256)) {
          thumbMap.set(item.sha256, url);
          changed = true;
        }
      }
      if (changed) applyThumbImages();
    } catch {
    }
  }
  function applyThumbImages() {
    for (const box of gridHost.querySelectorAll("[data-sha]")) {
      const sha = box.dataset.sha;
      if (!sha) continue;
      const url = thumbMap.get(sha);
      if (!url || box.querySelector("img")) continue;
      const img = doc.createElement("img");
      img.className = "un-qqm-thumb-img";
      img.src = url;
      img.alt = box.dataset.name ?? "";
      img.loading = "lazy";
      img.decoding = "async";
      box.querySelector(".un-qqm-thumb-placeholder")?.remove();
      box.prepend(img);
    }
  }
  async function runScan() {
    if (busy || signal.aborted) return;
    busy = true;
    const lock = ui.disable(scanBtn, refreshBtn, pruneBtn);
    try {
      const res = await ctx.invoke("scan", []);
      if (signal.aborted) return;
      ui.toast(fillTemplate(t.stickersScanDone, {
        total: res.total,
        added: res.added,
        moved: res.moved,
        updated: res.updated,
        missing: res.missing
      }));
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersLoadError, "bad");
    } finally {
      busy = false;
      lock.dispose();
    }
  }
  let aiPolling = false;
  let aiStarting = false;
  let aiStopping = false;
  let lastAiProcessed = -1;
  let onSingleDone;
  const outcomeLabels = {
    active: t.batchActive,
    queued: t.batchQueued,
    success: t.batchSuccess,
    failed: t.batchFailed,
    blocked: t.batchBlocked,
    skipped: t.batchSkipped
  };
  let latestResults = [];
  let reportJob;
  let reportPage = 0;
  let reportGeneration = 0;
  const outcomeByFile = /* @__PURE__ */ new Map();
  function renderReport(st) {
    if (st?.results?.length && st.mode !== "single") {
      const newJob = reportJob !== st.job;
      reportJob = st.job;
      latestResults = st.results;
      outcomeByFile.clear();
      for (const row of latestResults) {
        if (row.state === "active" || row.state === "failed") outcomeByFile.set(row.file, row.state);
      }
      reportSummary.textContent = `${t.batchReport} \xB7 ${fillTemplate(t.stickersAiTagRunning, {
        processed: st.processed,
        total: st.total,
        succeeded: st.succeeded,
        blocked: st.blocked,
        failed: st.failed
      })}`;
      if (newJob) showReportPage(0);
      else if (report.open) updateReportRows();
    }
    report.hidden = !latestResults.length;
  }
  function updateReportRows() {
    Array.from(reportList.children).forEach((line, i) => {
      const row = latestResults[reportPage * data.pageSize + i];
      if (!row) return;
      line.setAttribute("data-state", row.state);
      line.querySelector("strong").textContent = outcomeLabels[row.state];
    });
  }
  function showReportPage(page) {
    const gen = ++reportGeneration;
    const pages = Math.max(1, Math.ceil(latestResults.length / data.pageSize));
    reportPage = Math.min(pages - 1, Math.max(0, page));
    if (!report.open) return;
    reportPager.hidden = pages <= 1;
    reportPrev.disabled = reportPage === 0;
    reportNext.disabled = reportPage === pages - 1;
    reportPageLabel.textContent = `${reportPage + 1} / ${pages}`;
    const start = reportPage * data.pageSize;
    const rows = latestResults.slice(start, start + data.pageSize);
    const previews = /* @__PURE__ */ new Map();
    reportList.replaceChildren(...rows.map(({ file }) => {
      const line = ui.h("div", "un-qqm-result");
      const img = ui.h("img");
      img.alt = "";
      previews.set(file, img);
      line.append(img, ui.h("strong"), ui.h("span", null, file));
      return line;
    }));
    reportList.scrollTop = 0;
    updateReportRows();
    void ctx.invoke("thumbs", [[...previews.keys()]]).then((urls) => {
      if (signal.aborted || gen !== reportGeneration) return;
      for (const [file, img] of previews) if (urls[file]) img.src = urls[file];
    }).catch(() => {
    });
  }
  report.addEventListener("toggle", () => showReportPage(reportPage), { signal });
  function renderAutoTagState(st) {
    const isStandard = data.mode === "standard";
    if (isStandard) {
      stdVisionBanner.hidden = false;
      if (data.autoTagAvailable) {
        stdVisionBanner.classList.add("is-ok");
        stdVisionText.textContent = t.stickersStandardVisionReady;
        stdVisionJumpBtn.hidden = true;
      } else {
        stdVisionBanner.classList.remove("is-ok");
        stdVisionText.textContent = t.stickersStandardNeedVision;
        stdVisionJumpBtn.hidden = false;
      }
      const isGenericReason = !data.autoTagReason || /未连接支持自动打标/.test(data.autoTagReason);
      aiHint.textContent = data.autoTagAvailable === false && !isGenericReason ? data.autoTagReason ?? "" : "";
      aiHint.hidden = !aiHint.textContent;
    } else {
      stdVisionBanner.hidden = true;
      aiHint.textContent = data.autoTagAvailable === false ? data.autoTagReason ?? "" : "";
      aiHint.hidden = !aiHint.textContent;
    }
    if (st) checkTask.hidden = true;
    const running = st?.running === true;
    renderReport(st);
    syncSelection();
    aiStopBtn.hidden = !running;
    aiTagBtn.disabled = aiStarting || data.autoTagAvailable === false;
    aiStopBtn.disabled = aiStopping || st?.aborted === true;
    if (data.autoTagAvailable === false && data.autoTagReason) {
      aiTagBtn.title = data.autoTagReason;
    } else {
      aiTagBtn.title = `${t.tuningCardStickers} \u2192 ${t.tuningAdvStickers} \u2192 ${t.stickersAutoTagBatchSize}`;
    }
    if (running && st) {
      aiBanner.hidden = false;
      aiBanner.classList.add("is-running");
      aiBanner.classList.remove("is-error");
      aiTrack.hidden = false;
      aiBannerTitle.textContent = st.aborted ? t.stickersAiTagStopping : t.stickersAiTagActiveTitle;
      aiBannerText.textContent = fillTemplate(t.stickersAiTagRunning, {
        processed: st.processed,
        total: st.total,
        succeeded: st.succeeded,
        blocked: st.blocked,
        failed: st.failed
      });
      if (st.total > 0 && st.processed > 0) {
        const pct = Math.min(100, Math.max(4, Math.round(st.processed / st.total * 100)));
        aiFill.classList.remove("is-indeterminate");
        aiFill.style.width = `${pct}%`;
      } else {
        aiFill.classList.add("is-indeterminate");
        aiFill.style.width = "";
      }
      startAiPoll();
    } else if (st && st.lastError && !running) {
      aiBanner.hidden = false;
      aiBanner.classList.remove("is-running");
      aiBanner.classList.add("is-error");
      aiTrack.hidden = true;
      aiBannerTitle.textContent = t.stickersAiTagFailTitle;
      aiBannerText.textContent = st.succeeded > 0 || st.blocked > 0 ? fillTemplate(t.stickersAiTagPartialError, { succeeded: st.succeeded, failed: st.failed, error: st.lastError }) : st.lastError;
    } else {
      aiBanner.hidden = true;
      aiBanner.classList.remove("is-running", "is-error");
    }
    emptyTrashBtn.hidden = !(state.status === "trash" && data.trashCount > 0);
    clearCandidatesBtn.hidden = !(state.status === "candidate" && data.candidateCount > 0);
  }
  function startAiPoll() {
    if (aiPolling || signal.aborted) return;
    aiPolling = true;
    let failures = 0;
    const tick = async () => {
      if (signal.aborted) {
        aiPolling = false;
        return;
      }
      try {
        const st = await ctx.invoke("autoTagStatus", []);
        failures = 0;
        if (signal.aborted) {
          aiPolling = false;
          return;
        }
        data.autoTagStatus = st;
        if (ownedJob && ownedJob.id === st.job) {
          const set = selections[ownedJob.scope];
          for (const row of st.results ?? []) {
            if (row.state === "success" || row.state === "blocked") set.delete(row.file);
          }
          if (!st.running) ownedJob = void 0;
        }
        if (st.running && st.processed !== lastAiProcessed) {
          lastAiProcessed = st.processed;
          await fetchList(state.page);
        } else {
          renderAutoTagState(st);
        }
        if (st.running) {
          ctx.timeout(() => {
            void tick();
          }, 900);
          return;
        }
        aiPolling = false;
        lastAiProcessed = -1;
        const single = onSingleDone;
        onSingleDone = void 0;
        if (single) {
          single(st);
        } else if (st.aborted) {
          ui.toast(t.stickersAiTagStopped);
        } else if (st.lastError) {
          const msg = st.succeeded > 0 || st.blocked > 0 ? fillTemplate(t.stickersAiTagPartialError, { succeeded: st.succeeded, failed: st.failed, error: st.lastError }) : st.lastError;
          ui.toast(msg, "bad");
        } else {
          ui.toast(
            fillTemplate(t.stickersAiTagDone, { succeeded: st.succeeded, blocked: st.blocked, failed: st.failed }),
            "ok"
          );
        }
        await fetchList(state.page);
      } catch (e) {
        if (!signal.aborted && ++failures <= 3) {
          aiBannerText.textContent = t.pollInterrupted;
          if (failures === 1) ui.toast(t.pollInterrupted, "bad");
          ctx.timeout(() => void tick(), failures * 1500);
          return;
        }
        aiPolling = false;
        if (signal.aborted) return;
        aiBanner.hidden = true;
        checkTask.hidden = false;
        const error = e instanceof Error ? e : new Error(t.stickersLoadError);
        const single = onSingleDone;
        onSingleDone = void 0;
        if (single) single(error);
        else ui.toast(error.message, "bad");
      }
    };
    ctx.timeout(() => {
      void tick();
    }, 600);
  }
  async function runAutoTagBatch() {
    if (busy || batchBusy || aiStarting || signal.aborted || data.autoTagStatus?.running) return;
    const files = [...selected.keys()];
    const revision = data.revision;
    const jobScope = scope;
    if (!files.length && !data.untaggedCount) {
      ui.toast(t.stickersAiTagEmpty, "ok");
      return;
    }
    if (data.autoTagAvailable === false) {
      ui.toast(data.autoTagReason || t.stickersLoadError, "bad");
      return;
    }
    aiStarting = aiTagBtn.disabled = true;
    try {
      const marked = data.members.filter(([file, , hasTags]) => selected.has(file) && hasTags).length;
      if (marked && !await confirmChange(ctx, {
        title: t.batchTag,
        danger: true,
        body: fillTemplate(t.batchOverwrite, { count: files.length, marked })
      })) return;
      if (signal.aborted) return;
      syncSelection();
      const st = await ctx.invoke("autoTagStart", [files.length ? { mode: "files", files, revision, overwrite: marked > 0 } : { mode: "untagged" }]);
      if (signal.aborted) return;
      if (files.length && st.job && st.running) ownedJob = { id: st.job, scope: jobScope };
      data.autoTagStatus = st;
      if (!st.running && st.total === 0) {
        ui.toast(st.lastError || t.stickersAiTagEmpty, st.lastError ? "bad" : "ok");
      } else if (st.running) {
        ui.toast(fillTemplate(t.stickersAiTagStartedToast, { total: st.total }));
      }
      renderReport(st);
      renderGrid();
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersLoadError, "bad");
    } finally {
      aiStarting = false;
      if (!signal.aborted) {
        renderAutoTagState(data.autoTagStatus);
        if (doc.activeElement === aiTagBtn || doc.activeElement?.matches("body")) {
          (aiTagBtn.hidden ? aiStopBtn : aiTagBtn).focus({ preventScroll: true });
        }
      }
    }
  }
  async function stopAutoTag() {
    if (signal.aborted || aiStopping) return;
    aiStopping = aiStopBtn.disabled = true;
    try {
      const st = await ctx.invoke("autoTagStop", []);
      if (signal.aborted) return;
      data.autoTagStatus = st;
      renderAutoTagState(st);
      if (doc.activeElement === aiStopBtn || doc.activeElement?.matches("body")) manageBtn.focus({ preventScroll: true });
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
    } finally {
      aiStopping = false;
      aiStopBtn.disabled = data.autoTagStatus?.aborted === true;
    }
  }
  async function runEmptyTrash() {
    if (busy || signal.aborted || !data.trashCount) return;
    const { revision, trashCount } = data;
    const ok = await confirmChange(ctx, {
      title: t.stickersEmptyTrashBtn,
      danger: true,
      body: fillTemplate(t.stickersEmptyTrashConfirm, { count: trashCount })
    });
    if (!ok || signal.aborted) return;
    busy = true;
    const lock = ui.disable(emptyTrashBtn, scanBtn, refreshBtn);
    try {
      const res = await ctx.invoke("emptyTrash", [revision]);
      if (signal.aborted) return;
      state.status = res.failed ? "trash" : "all";
      ui.toast(
        fillTemplate(t.stickersClearResult, { deleted: res.deleted, missing: res.missing, failed: res.failed }),
        res.failed ? "bad" : void 0
      );
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
    } finally {
      busy = false;
      lock.dispose();
    }
  }
  async function runClearCandidates() {
    if (busy || signal.aborted || !data.candidateCount) return;
    const revision = data.revision;
    const ok = await confirmChange(ctx, {
      title: t.stickersClearCandidatesBtn,
      body: fillTemplate(t.stickersClearCandidatesConfirm, { count: data.candidateCount }),
      danger: true
    });
    if (!ok || signal.aborted) return;
    busy = true;
    const lock = ui.disable(clearCandidatesBtn, scanBtn, refreshBtn);
    try {
      const res = await ctx.invoke("clearCandidates", [revision]);
      if (signal.aborted) return;
      state.status = res.failed ? "candidate" : "all";
      ui.toast(
        fillTemplate(t.stickersClearResult, { deleted: res.deleted, missing: res.missing, failed: res.failed }),
        res.failed ? "bad" : void 0
      );
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
    } finally {
      busy = false;
      lock.dispose();
    }
  }
  async function runPrune() {
    if (busy || signal.aborted || !data.missingCount) return;
    const { revision, missingCount } = data;
    const ok = await confirmChange(ctx, {
      title: t.stickersPrune,
      body: fillTemplate(t.stickersPruneHelp, { count: missingCount }),
      danger: true
    });
    if (!ok || signal.aborted) return;
    busy = true;
    const lock = ui.disable(scanBtn, refreshBtn, pruneBtn);
    try {
      const res = await ctx.invoke("pruneMissing", [revision]);
      if (signal.aborted) return;
      if (state.status === "missing") state.status = "all";
      ui.toast(fillTemplate(t.stickersPruneDone, { removed: res.removed }));
      await fetchList(0);
    } catch (e) {
      if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
    } finally {
      busy = false;
      lock.dispose();
    }
  }
  function renderFolderSelect() {
    const opts = [
      { value: "", label: `${t.stickersFolderAll} (${data.total})` }
    ];
    if (data.hasRootFiles) {
      const subTotal = data.folders.reduce((n, f) => n + f.count, 0);
      opts.push({ value: ".", label: `${t.stickersFolderRoot} (${Math.max(0, data.total - subTotal)})` });
    }
    for (const f of data.folders) {
      opts.push({ value: f.name, label: `${f.name} (${f.count})` });
    }
    if (state.folder && !opts.some((o) => o.value === state.folder)) {
      opts.push({ value: state.folder, label: state.folder });
    }
    folderSelect.replaceChildren(...opts.map((o) => {
      const opt = doc.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      return opt;
    }));
    folderSelect.value = state.folder;
    const activeFolder = state.folder && state.folder !== "." ? data.folders.find((f) => f.name === state.folder) : void 0;
    if (activeFolder && activeFolder.description) {
      folderCaptionStrip.hidden = false;
      folderCaptionText.textContent = `${activeFolder.name} \xB7 ${activeFolder.description}`;
    } else {
      folderCaptionStrip.hidden = true;
      folderCaptionText.textContent = "";
    }
    const st = data.stealerStats;
    if (state.status === "candidate" && st) {
      const rejected = st.rejectedSize + st.rejectedExif + st.rejectedShape + st.rejectedDup + st.rateLimited;
      stealerStatsStrip.hidden = false;
      stealerStatsStrip.textContent = fillTemplate(t.stickersStealStatsLine, {
        observed: st.observed,
        waiting: st.waiting,
        downloaded: st.downloaded,
        rejected
      });
      stealerStatsStrip.title = fillTemplate(t.stickersStealStatsTip, {
        dup: st.rejectedDup,
        size: st.rejectedSize,
        exif: st.rejectedExif,
        shape: st.rejectedShape,
        rate: st.rateLimited
      });
    } else {
      stealerStatsStrip.hidden = true;
    }
  }
  function openFolderManager(focusFolder) {
    activeDrawer?.dispose();
    let drawerClosed = false;
    const body = ui.h("div", "un-qqm-drawer");
    const createSec = ui.h("div", "un-qqm-drawer-sec");
    createSec.append(ui.h("div", "un-qqm-field-label", t.stickersFolderCreateTitle));
    const createRow = ui.h("div", "un-qqm-folder-create-row");
    const nameInput = ui.input({ placeholder: t.stickersFolderNamePlaceholder });
    nameInput.setAttribute("aria-label", t.stickersFolderNamePlaceholder);
    nameInput.maxLength = 24;
    const descInput = ui.input({ placeholder: t.stickersFolderDescPlaceholder });
    descInput.setAttribute("aria-label", t.stickersFolderDescPlaceholder);
    descInput.maxLength = 80;
    const createBtn = qqmBtn(ctx, t.stickersFolderCreateBtn, "nori-sprout-plus", {
      variant: "primary",
      size: "sm",
      onClick: () => void submitCreate()
    });
    createRow.append(nameInput, descInput, createBtn);
    createSec.append(createRow);
    const listSec = ui.h("div", "un-qqm-drawer-sec");
    listSec.append(ui.h("div", "un-qqm-field-label", t.stickersFolderListTitle));
    const listWrap = ui.h("div", "un-qqm-folder-list");
    listSec.append(listWrap);
    function renderFolderRows(folders) {
      if (!folders.length) {
        listWrap.replaceChildren(ui.h("span", "un-qqm-chip-empty", t.stickersFolderEmptyList));
        return;
      }
      const rows = folders.map((f) => {
        const row = ui.h("div", "un-qqm-folder-row");
        const head = ui.h("div", "un-qqm-folder-row-head");
        const ident = ui.h("span", "un-qqm-folder-row-name");
        ident.append(svgIcon(doc, "nori-mail-folder", 13, "un-qqm-icon"), ui.h("span", null, f.name));
        head.append(ident, ui.h("span", "un-qqm-chip un-qqm-tabular", String(f.count)));
        const editRow = ui.h("div", "un-qqm-folder-row-edit");
        let baseline = f.description ?? "";
        const input = ui.input({
          value: baseline,
          placeholder: t.stickersFolderDescPlaceholder,
          onInput: () => {
            saveMetaBtn.disabled = input.value.trim() === baseline.trim();
          },
          onCommit: () => {
            if (!saveMetaBtn.disabled) void submitMeta();
          }
        });
        input.setAttribute("aria-label", `${t.stickersFolderDescPlaceholder} \xB7 ${f.name}`);
        input.defaultValue = baseline;
        input.maxLength = 80;
        const saveMetaBtn = qqmBtn(ctx, t.stickersFolderSaveBtn, "nori-bloom-check", {
          size: "sm",
          onClick: () => void submitMeta()
        });
        saveMetaBtn.disabled = true;
        async function submitMeta() {
          if (busy || drawerClosed || signal.aborted) return;
          busy = true;
          const lock = ui.disable(input, saveMetaBtn);
          try {
            const res = await ctx.invoke("saveFolderMeta", [f.name, input.value]);
            if (signal.aborted) return;
            data.revision = res.revision;
            baseline = res.folder.description;
            input.value = input.defaultValue = baseline;
            ui.toast(t.stickersFolderMetaSaved);
            await fetchList(state.page);
          } catch (e) {
            if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
          } finally {
            busy = false;
            lock.dispose();
            saveMetaBtn.disabled = input.value.trim() === baseline.trim();
          }
        }
        editRow.append(input, saveMetaBtn);
        row.append(head, editRow);
        if (focusFolder && f.name === focusFolder) {
          ctx.timeout(() => {
            if (!drawerClosed && input.isConnected) input.focus();
          }, 60);
        }
        return row;
      });
      listWrap.replaceChildren(...rows);
    }
    async function submitCreate() {
      const name = nameInput.value.trim();
      if (!name || busy || drawerClosed || signal.aborted) return;
      busy = true;
      const lock = ui.disable(nameInput, descInput, createBtn);
      try {
        const res = await ctx.invoke("createFolder", [name, descInput.value]);
        if (signal.aborted) return;
        data.revision = res.revision;
        nameInput.value = "";
        descInput.value = "";
        ui.toast(fillTemplate(t.stickersFolderCreated, { name: res.folder.name }));
        await fetchList(state.page);
        if (!drawerClosed) renderFolderRows(data.folders);
      } catch (e) {
        if (!signal.aborted) ui.toast(e instanceof Error ? e.message : t.stickersSaveError, "bad");
      } finally {
        busy = false;
        lock.dispose();
      }
    }
    nameInput.addEventListener("keydown", (ev) => {
      if (!ev.isComposing && ev.key === "Enter") {
        ev.preventDefault();
        void submitCreate();
      }
    }, { signal });
    descInput.addEventListener("keydown", (ev) => {
      if (!ev.isComposing && ev.key === "Enter") {
        ev.preventDefault();
        void submitCreate();
      }
    }, { signal });
    renderFolderRows(data.folders);
    body.append(createSec, listSec);
    editorDirty = () => !!(nameInput.value.trim() || descInput.value.trim()) || Array.from(listWrap.querySelectorAll("input")).some((input) => input.value.trim() !== input.defaultValue.trim());
    activeDrawer = panelDrawer(ctx, t.stickersFolderManageTitle, body, () => {
      drawerClosed = true;
      editorDirty = void 0;
    });
  }
  function renderStatusSeg() {
    const items = [
      { id: "all", label: t.stickersStatusAll, count: data.total },
      { id: "mood", label: t.stickersStatusMood, count: data.taggedMoodCount },
      { id: "untagged", label: t.stickersStatusUntagged, count: data.untaggedCount }
    ];
    if (data.candidateCount > 0 || state.status === "candidate") {
      items.push({ id: "candidate", label: t.stickersStatusCandidate, count: data.candidateCount });
    }
    if (data.blockedCount > 0 || state.status === "blocked") {
      items.push({ id: "blocked", label: t.stickersStatusBlocked, count: data.blockedCount });
    }
    if (data.trashCount > 0 || state.status === "trash") {
      items.push({ id: "trash", label: t.stickersStatusTrash, count: data.trashCount });
    }
    if (data.missingCount > 0 || state.status === "missing") {
      items.push({ id: "missing", label: t.stickersStatusMissing, count: data.missingCount });
    }
    renderAutoTagState(data.autoTagStatus);
    replaceChoices(statusSeg, ...items.map((entry) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.dataset.choice = entry.id;
      b.className = "un-qqm-seg-btn";
      b.setAttribute("aria-pressed", String(state.status === entry.id));
      b.append(ui.h("span", null, entry.label));
      if (entry.count !== void 0) {
        const cls = entry.id === "candidate" && entry.count > 0 ? "un-qqm-tag-cnt is-candidate-alert" : "un-qqm-tag-cnt";
        b.append(ui.h("span", cls, String(entry.count)));
      }
      b.addEventListener("click", () => {
        if (state.status === entry.id && !galleryCard.inert) return;
        onlySelected = false;
        state.status = entry.id;
        void fetchList(0);
      }, { signal });
      return b;
    }));
  }
  function renderTagFilters() {
    filterCard.note.textContent = [...state.tags].join(" / ");
    const moodHead = ui.h("div", "un-qqm-tag-group-head");
    const moodLabel = ui.h("span", "un-qqm-tag-group-label");
    moodLabel.append(svgIcon(doc, "nori-smile", 14, "un-qqm-icon"), ui.h("span", null, t.stickersMoodGroup));
    const filterCtrls = ui.h("div", "un-qqm-actions");
    if (state.tags.size >= 2) {
      filterCtrls.append(qqmBtn(ctx, state.match === "all" ? t.stickersMatchAll : t.stickersMatchAny, void 0, {
        size: "sm",
        onClick: () => {
          state.match = state.match === "all" ? "any" : "all";
          onlySelected = false;
          void fetchList(0);
        }
      }));
    }
    if (hasActiveFilters()) {
      filterCtrls.append(qqmBtn(ctx, t.stickersClearFilters, "nori-ink-cross", {
        size: "sm",
        onClick: clearFilters
      }));
    }
    moodHead.append(moodLabel, filterCtrls);
    const moodCloud = ui.h("div", "un-qqm-tag-cloud");
    for (const mood of data.moods) {
      const cnt = data.moodCounts[mood] ?? 0;
      const active = state.tags.has(mood);
      const b = doc.createElement("button");
      b.type = "button";
      b.className = `un-qqm-tag-btn is-mood${cnt === 0 ? " is-zero" : ""}`;
      b.dataset.choice = mood;
      b.setAttribute("aria-pressed", String(active));
      b.append(ui.h("span", null, mood), ui.h("span", "un-qqm-tag-cnt", String(cnt)));
      b.addEventListener("click", () => {
        onlySelected = false;
        if (state.tags.has(mood)) state.tags.delete(mood);
        else state.tags.add(mood);
        void fetchList(0);
      }, { signal });
      moodCloud.append(b);
    }
    replaceChoices(moodGroup, moodHead, moodCloud);
    if (data.customTagCounts.length === 0) {
      customGroup.hidden = true;
      customGroup.replaceChildren();
      return;
    }
    customGroup.hidden = false;
    const customHead = ui.h("div", "un-qqm-tag-group-head");
    const customLabel = ui.h("span", "un-qqm-tag-group-label");
    customLabel.append(
      svgIcon(doc, "nori-tag", 14, "un-qqm-icon"),
      ui.h("span", null, `${t.stickersCustomGroup} \xB7 ${data.customTagCounts.length}`)
    );
    customHead.append(customLabel);
    const MAX_PREVIEW = 24;
    if (data.customTagCounts.length > MAX_PREVIEW) {
      customHead.append(qqmBtn(
        ctx,
        state.expandCustom ? t.stickersShowLessTags : fillTemplate(t.stickersShowMoreTags, { count: data.customTagCounts.length }),
        void 0,
        {
          size: "sm",
          onClick: () => {
            state.expandCustom = !state.expandCustom;
            renderTagFilters();
          }
        }
      ));
    }
    const visibleCustom = state.expandCustom ? data.customTagCounts : data.customTagCounts.filter((entry, idx) => idx < MAX_PREVIEW || state.tags.has(entry.tag));
    const customCloud = ui.h("div", "un-qqm-tag-cloud");
    for (const entry of visibleCustom) {
      const active = state.tags.has(entry.tag);
      const b = doc.createElement("button");
      b.type = "button";
      b.className = "un-qqm-tag-btn is-custom";
      b.dataset.choice = entry.tag;
      b.setAttribute("aria-pressed", String(active));
      b.append(ui.h("span", null, entry.tag), ui.h("span", "un-qqm-tag-cnt", String(entry.count)));
      b.addEventListener("click", () => {
        onlySelected = false;
        if (state.tags.has(entry.tag)) state.tags.delete(entry.tag);
        else state.tags.add(entry.tag);
        void fetchList(0);
      }, { signal });
      customCloud.append(b);
    }
    replaceChoices(customGroup, customHead, customCloud);
  }
  function renderGrid() {
    if (data.items.length === 0) {
      const empty = ui.h("div", "un-qqm-empty");
      empty.append(
        svgIcon(doc, "nori-moon-frame", 24, "un-qqm-icon"),
        ui.h("span", null, data.total === 0 ? t.stickersEmpty : t.stickersNoMatches)
      );
      if (data.total > 0 && hasActiveFilters()) {
        empty.append(qqmBtn(ctx, t.stickersClearFilters, "nori-ink-cross", { size: "sm", onClick: clearFilters }));
      }
      gridHost.replaceChildren(empty);
      return;
    }
    const grid = ui.h("div", "un-qqm-grid");
    for (const item of data.items) {
      const card = doc.createElement("button");
      card.type = "button";
      card.className = `un-qqm-sticker-card${item.missing ? " is-missing" : ""}`;
      card.dataset.choice = item.sha256;
      card.dataset.record = item.sha256;
      card.setAttribute("aria-label", `${t.stickersEdit} \xB7 ${item.file}`);
      card.addEventListener("click", () => openEditor(item), { signal });
      const thumbBox = ui.h("div", "un-qqm-thumb-box");
      thumbBox.dataset.sha = item.sha256;
      thumbBox.dataset.name = item.name;
      const cached = thumbMap.get(item.sha256);
      if (cached && !item.missing) {
        const img = doc.createElement("img");
        img.className = "un-qqm-thumb-img";
        img.src = cached;
        img.alt = item.name;
        img.loading = "lazy";
        img.decoding = "async";
        thumbBox.append(img);
      } else {
        const ph = ui.h("span", "un-qqm-thumb-placeholder");
        ph.append(svgIcon(doc, item.missing ? "nori-shield-alert" : "nori-moon-frame", 24, "un-qqm-icon"));
        thumbBox.append(ph);
      }
      if (item.folder && state.folder === "") {
        const fb = ui.h("span", "un-qqm-folder-badge");
        fb.title = item.folder;
        fb.append(svgIcon(doc, "nori-mail-folder", 11, "un-qqm-icon"), ui.h("span", null, item.folder));
        thumbBox.append(fb);
      }
      if (item.cues.length > 0 && !item.missing) {
        const cb = ui.h("span", "un-qqm-cues-badge", t.stickersCuesBadge);
        cb.title = item.cues.join(", ");
        thumbBox.append(cb);
      }
      if (item.missing) {
        const mb = ui.h("span", "un-qqm-missing-badge");
        mb.append(svgIcon(doc, "nori-shield-alert", 11, "un-qqm-icon"), ui.h("span", null, t.stickersMissingBadge));
        thumbBox.append(mb);
      }
      const nameEl = ui.h("div", "un-qqm-card-name", item.name);
      nameEl.title = item.file;
      const tagsEl = ui.h("div", "un-qqm-card-tags");
      if (item.tags.length === 0) {
        tagsEl.append(ui.h("span", "un-qqm-mini-tag is-untagged", t.stickersUntagged));
      } else {
        const ordered = [
          ...item.tags.filter((tag) => moodSet.has(tag)),
          ...item.tags.filter((tag) => !moodSet.has(tag))
        ];
        const MAX_CARD_TAGS = 5;
        for (const tag of ordered.slice(0, MAX_CARD_TAGS)) {
          tagsEl.append(ui.h("span", `un-qqm-mini-tag ${moodSet.has(tag) ? "is-mood" : "is-custom"}`, tag));
        }
        if (ordered.length > MAX_CARD_TAGS) {
          tagsEl.append(ui.h("span", "un-qqm-mini-tag un-qqm-tabular", `+${ordered.length - MAX_CARD_TAGS}`));
        }
      }
      card.append(thumbBox, nameEl, tagsEl);
      const tile = ui.h("div", "un-qqm-tile");
      const pick = ui.h("label", "un-qqm-pick");
      const box = ui.h("input");
      box.type = "checkbox";
      box.value = item.file;
      box.dataset.choice = `pick:${item.file}`;
      box.setAttribute("aria-label", item.file);
      box.checked = selected.has(item.file);
      box.disabled = batchBusy || aiStarting || !!data.autoTagStatus?.running;
      box.addEventListener("click", (e) => {
        const a = data.matches.indexOf(anchor);
        const b = data.matches.indexOf(item.file);
        const range = e.shiftKey && a >= 0 && b >= 0;
        choose(range ? data.matches.slice(Math.min(a, b), Math.max(a, b) + 1) : [item.file], box.checked);
        if (!range) anchor = item.file;
      }, { signal });
      pick.append(box);
      tile.append(card, pick);
      const outcome = outcomeByFile.get(item.file);
      if (outcome) {
        const badge = ui.h("span", "un-qqm-outcome", outcomeLabels[outcome]);
        badge.dataset.state = outcome;
        thumbBox.append(badge);
      }
      grid.append(tile);
    }
    replaceChoices(gridHost, grid);
  }
  function render() {
    const target = folderTarget.value;
    folderTarget.replaceChildren(...["", ...data.folders.map((f) => f.name).filter((f) => f !== "_stolen" && !f.startsWith("_stolen/"))].map((name) => {
      const option = ui.h("option", null, name || t.stickersFolderRoot);
      option.value = name;
      return option;
    }));
    if (Array.from(folderTarget.options).some((opt) => opt.value === target)) folderTarget.value = target;
    pruneBtn.hidden = data.missingCount === 0;
    syncSettingsUi();
    renderFolderSelect();
    renderStatusSeg();
    renderTagFilters();
    renderGrid();
    const showPager = data.filtered > 0;
    pager.hidden = !showPager;
    pageInfo.textContent = `${data.filtered} / ${data.total}` + (data.pages > 1 ? ` \xB7 ${data.page + 1} / ${data.pages}` : "");
    prevBtn.hidden = nextBtn.hidden = data.pages < 2;
    prevBtn.disabled = data.page <= 0;
    nextBtn.disabled = data.page + 1 >= data.pages;
  }
  function openEditor(item) {
    activeDrawer?.dispose();
    let drawerClosed = false;
    let taggingThis = false;
    const { maxTags, maxTagChars } = data.limits;
    const draftTags = [...item.tags];
    const body = ui.h("div", "un-qqm-drawer");
    const hero = ui.h("div", "un-qqm-drawer-hero");
    const previewBox = ui.h("div", "un-qqm-drawer-thumb");
    const cachedUrl = thumbMap.get(item.sha256);
    if (cachedUrl && !item.missing) {
      const img = doc.createElement("img");
      img.className = "un-qqm-thumb-img";
      img.src = cachedUrl;
      img.alt = item.name;
      previewBox.append(img);
    } else {
      previewBox.append(svgIcon(doc, item.missing ? "nori-shield-alert" : "nori-moon-frame", 24, "un-qqm-icon"));
    }
    const metaCol = ui.h("div", "un-qqm-drawer-meta-col");
    metaCol.append(
      ui.h("div", "un-qqm-drawer-path", item.file),
      ui.h("div", "un-qqm-drawer-sub", `${item.mime.replace("image/", "").toUpperCase()} \xB7 ${formatBytes(item.size)} \xB7 ${item.folder || t.stickersFolderRoot}`)
    );
    if (item.missing) metaCol.append(makeChip(t.stickersMissingBadge, "warn"));
    hero.append(previewBox, metaCol);
    const drawerAiBox = ui.h("div", "un-qqm-drawer-ai-status");
    drawerAiBox.setAttribute("role", "status");
    drawerAiBox.setAttribute("aria-live", "polite");
    drawerAiBox.hidden = true;
    const drawerAiRow = ui.h("div", "un-qqm-ai-banner-ident");
    const drawerAiDot = ui.h("span", "un-qqm-pulse-dot");
    const drawerAiMsg = ui.h("span", "un-qqm-ai-banner-title");
    drawerAiRow.append(drawerAiDot, drawerAiMsg);
    const drawerAiTrack = ui.h("div", "un-qqm-progress-track");
    const drawerAiFill = ui.h("div", "un-qqm-progress-fill is-indeterminate");
    drawerAiTrack.append(drawerAiFill);
    drawerAiBox.append(drawerAiRow, drawerAiTrack);
    const tagCounter = ui.h("span", "un-qqm-chip un-qqm-tabular");
    tagCounter.setAttribute("role", "status");
    const moodSec = ui.h("div", "un-qqm-drawer-sec");
    const moodTitle = ui.h("h4", "un-qqm-drawer-sec-title");
    moodTitle.append(svgIcon(doc, "nori-smile", 14, "un-qqm-icon"), ui.h("span", null, t.stickersMoodGroup));
    const moodCloud = ui.h("div", "un-qqm-tag-cloud");
    moodSec.append(moodTitle, moodCloud);
    const customSec = ui.h("div", "un-qqm-drawer-sec");
    const customTitle = ui.h("h4", "un-qqm-drawer-sec-title");
    customTitle.append(svgIcon(doc, "nori-tag", 14, "un-qqm-icon"), ui.h("span", null, t.stickersCustomGroup));
    const selectedCustomCloud = ui.h("div", "un-qqm-tag-cloud");
    const inputRow = ui.h("div", "un-qqm-custom-input-row");
    const customInput = ui.input({
      placeholder: t.stickersCustomPlaceholder,
      onInput: () => renderSuggestions()
    });
    customInput.setAttribute("aria-label", t.stickersCustomPlaceholder);
    const addBtn = qqmBtn(ctx, t.stickersAddTag, "nori-sprout-plus", {
      size: "sm",
      onClick: () => commitInputTags()
    });
    inputRow.append(customInput, addBtn);
    const suggestWrap = ui.h("div", "un-qqm-drawer-sec");
    const suggestCloud = ui.h("div", "un-qqm-tag-cloud");
    suggestWrap.append(ui.h("p", "un-qqm-drawer-hint", t.stickersSuggestions), suggestCloud);
    customSec.append(customTitle, selectedCustomCloud, inputRow, suggestWrap);
    const folderMoveSelect = ui.select({ cls: "un-qqm-drawer-folder-select" });
    const folderMoveOpts = [
      { value: "", label: t.stickersFolderRoot },
      ...data.folders.filter((f) => f.name !== "_stolen").map((f) => ({ value: f.name, label: f.description ? `${f.name} \xB7 ${f.description}` : f.name }))
    ];
    if (item.folder && item.folder !== "_stolen" && !folderMoveOpts.some((o) => o.value === item.folder)) {
      folderMoveOpts.push({ value: item.folder, label: item.folder });
    }
    folderMoveSelect.replaceChildren(...folderMoveOpts.map((o) => {
      const opt = doc.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      return opt;
    }));
    const initialMoveFolder = item.status === "library" ? item.folder === "_stolen" ? "" : item.folder : item.folder && item.folder !== "_stolen" ? item.folder : state.folder && state.folder !== "." && state.folder !== "_stolen" ? state.folder : "";
    folderMoveSelect.value = initialMoveFolder;
    folderMoveSelect.setAttribute("aria-label", item.status === "library" ? t.stickersFolderField : t.stickersPromoteFolderField);
    const descInput = ui.input({
      value: item.desc ?? "",
      placeholder: t.stickersDescPlaceholder
    });
    descInput.setAttribute("aria-label", t.stickersDescTitle);
    const avoidInput = ui.input({
      value: item.avoid ?? "",
      placeholder: t.stickersAvoidPlaceholder
    });
    avoidInput.setAttribute("aria-label", t.stickersAvoidTitle);
    let draftTone = item.tone ?? "neutral";
    const toneSeg = ui.segmented([
      { value: "cute", label: t.stickersToneCute },
      { value: "neutral", label: t.stickersToneNeutral },
      { value: "fierce", label: t.stickersToneFierce },
      { value: "rude", label: t.stickersToneRude }
    ], {
      value: draftTone,
      size: "sm",
      onSelect: (v) => {
        draftTone = v;
      }
    });
    let draftPinned = item.pinned === true;
    const pinnedCb = ui.checkbox(t.stickersPinnedLabel, {
      checked: draftPinned,
      onChange: (v) => {
        draftPinned = v;
      }
    });
    const metaSec = ui.h("div", "un-qqm-drawer-sec");
    metaSec.append(
      ui.h("div", "un-qqm-field-label", item.status === "library" ? t.stickersFolderField : t.stickersPromoteFolderField),
      folderMoveSelect,
      ui.h("div", "un-qqm-field-label", t.stickersDescTitle),
      descInput,
      ui.h("div", "un-qqm-field-label", t.stickersAvoidTitle),
      avoidInput,
      ui.h("div", "un-qqm-field-label", t.stickersToneTitle),
      toneSeg.el,
      pinnedCb.el
    );
    const cuesFold = ui.h("details", "un-qqm-drawer-fold");
    cuesFold.open = item.cues.length > 0;
    const cuesInput = ui.input({
      value: item.cues.join(", "),
      placeholder: t.stickersCuesPlaceholder
    });
    cuesInput.setAttribute("aria-label", t.stickersCuesTitle);
    cuesFold.append(ui.h("summary", null, t.stickersCuesTitle), cuesInput);
    const actions = ui.actions();
    actions.classList.add("un-qqm-editor-actions");
    const aiSingleBtn = qqmBtn(ctx, t.stickersAiTagSingle, "nori-star-lens", {
      size: "sm",
      onClick: () => void runSingleAiTag()
    });
    aiSingleBtn.disabled = data.autoTagAvailable === false || data.autoTagStatus?.running === true || item.missing;
    aiSingleBtn.title = data.autoTagAvailable === false ? data.autoTagReason || "" : "";
    const drawerNeedVisionNote = data.autoTagAvailable === false ? ui.h(
      "p",
      "un-qqm-desc",
      data.mode === "standard" ? t.stickersDrawerNeedVisionHint : data.autoTagReason || t.stickersDrawerNeedVisionHint
    ) : null;
    const saveBtn = qqmBtn(ctx, t.stickersSave, "nori-pencil", {
      variant: "primary",
      onClick: () => void submitSave()
    });
    actions.append(tagCounter, aiSingleBtn);
    if (item.status === "candidate" || item.status === "blocked" || item.status === "trash") {
      const promoteBtn = qqmBtn(ctx, item.status === "candidate" ? t.stickersPromoteBtn : t.stickersRestoreBtn, "nori-bloom-check", {
        size: "sm",
        onClick: () => void runStatusOp("promote")
      });
      actions.append(promoteBtn);
    }
    if (item.status !== "blocked") {
      const blockBtn = qqmBtn(ctx, t.stickersBlockBtn, "nori-ink-cross", {
        variant: "danger",
        size: "sm",
        onClick: () => void runStatusOp("block")
      });
      actions.append(blockBtn);
    }
    actions.append(saveBtn);
    if (drawerNeedVisionNote) body.append(hero, drawerAiBox, moodSec, customSec, metaSec, cuesFold, drawerNeedVisionNote, actions);
    else body.append(hero, drawerAiBox, moodSec, customSec, metaSec, cuesFold, actions);
    function lockEditor() {
      const active = doc.activeElement;
      const lock = ui.disable(...body.querySelectorAll("input,button,select"));
      return { dispose() {
        lock.dispose();
        if (!signal.aborted && !drawerClosed && active instanceof HTMLElement && body.contains(active) && doc.activeElement?.matches("body")) active.focus({ preventScroll: true });
      } };
    }
    function toggleTag(tag) {
      if (taggingThis) return;
      const idx = draftTags.indexOf(tag);
      if (idx >= 0) {
        draftTags.splice(idx, 1);
      } else {
        if (draftTags.length >= maxTags) {
          ui.toast(fillTemplate(t.stickersTagCount, { count: draftTags.length, max: maxTags }), "bad");
          return;
        }
        draftTags.push(tag);
      }
      renderDraft();
    }
    function commitInputTags() {
      if (taggingThis) return;
      const pieces = customInput.value.split(/[,，]/).map((s) => s.trim().normalize("NFC")).filter(Boolean);
      if (!pieces.length) {
        customInput.value = "";
        return;
      }
      const rejected = [];
      for (const raw of pieces) {
        if ([...raw].length > maxTagChars) {
          ui.toast(`${raw.slice(0, 12)}\u2026 (> ${maxTagChars})`, "bad");
          rejected.push(raw);
          continue;
        }
        if (draftTags.includes(raw)) continue;
        if (draftTags.length >= maxTags) {
          if (!rejected.length) ui.toast(fillTemplate(t.stickersTagCount, { count: draftTags.length, max: maxTags }), "bad");
          rejected.push(raw);
          continue;
        }
        draftTags.push(raw);
      }
      customInput.value = rejected.join(", ");
      renderDraft();
      customInput.focus();
    }
    customInput.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      if (ev.key === "Enter" || ev.key === "," || ev.key === "\uFF0C") {
        ev.preventDefault();
        commitInputTags();
      }
    }, { signal });
    function renderSuggestions() {
      const q = customInput.value.trim().toLowerCase();
      const candidates = data.customTagCounts.filter((c) => !draftTags.includes(c.tag) && (!q || c.tag.toLowerCase().includes(q))).slice(0, 20);
      suggestWrap.hidden = candidates.length === 0;
      suggestCloud.replaceChildren(...candidates.map((c) => {
        const b = doc.createElement("button");
        b.type = "button";
        b.className = "un-qqm-tag-btn is-custom";
        b.append(svgIcon(doc, "nori-sprout-plus", 11, "un-qqm-icon"), ui.h("span", null, c.tag));
        b.addEventListener("click", () => {
          toggleTag(c.tag);
          customInput.focus();
        }, { signal });
        return b;
      }));
    }
    function renderDraft() {
      tagCounter.textContent = fillTemplate(t.stickersTagCount, { count: draftTags.length, max: maxTags });
      replaceChoices(moodCloud, ...data.moods.map((mood) => {
        const selected2 = draftTags.includes(mood);
        const b = doc.createElement("button");
        b.type = "button";
        b.className = "un-qqm-tag-btn is-mood";
        b.dataset.choice = mood;
        b.setAttribute("aria-pressed", String(selected2));
        b.textContent = mood;
        b.addEventListener("click", () => toggleTag(mood), { signal });
        return b;
      }));
      const customSelected = draftTags.filter((tag) => !moodSet.has(tag));
      selectedCustomCloud.hidden = customSelected.length === 0;
      selectedCustomCloud.replaceChildren(...customSelected.map((tag) => {
        const pill = ui.h("span", "un-qqm-draft-tag");
        pill.append(ui.h("span", null, tag));
        const rm = doc.createElement("button");
        rm.type = "button";
        rm.className = "un-qqm-draft-remove";
        rm.setAttribute("aria-label", `${t.removeItem} \xB7 ${tag}`);
        rm.append(svgIcon(doc, "nori-ink-cross", 11, "un-qqm-icon"));
        rm.addEventListener("click", () => {
          toggleTag(tag);
          customInput.focus();
        }, { signal });
        pill.append(rm);
        return pill;
      }));
      renderSuggestions();
    }
    function setDrawerAiBanner(kind, text = "") {
      drawerAiBox.hidden = kind === "hidden";
      drawerAiBox.classList.toggle("is-running", kind === "running");
      drawerAiBox.classList.toggle("is-done", kind === "done");
      drawerAiBox.classList.toggle("is-error", kind === "error");
      drawerAiTrack.hidden = kind !== "running";
      drawerAiMsg.textContent = text;
    }
    function setSingleBtnLabel(text) {
      const span = aiSingleBtn.querySelector("span");
      if (span) span.textContent = text;
    }
    async function runSingleAiTag() {
      if (busy || taggingThis || signal.aborted) return;
      if ((customInput.value.trim() || metadata() !== savedMetadata) && !await confirmChange(ctx, { title: t.stickersAiTagSingle, body: t.replaceDraft })) return;
      if (signal.aborted || drawerClosed) return;
      if (data.autoTagAvailable === false) {
        ui.toast(data.autoTagReason || t.stickersLoadError, "bad");
        return;
      }
      taggingThis = true;
      setSingleBtnLabel(t.stickersAiTaggingBtn);
      setDrawerAiBanner("running", t.stickersAiTagSingleRunning);
      const lock = lockEditor();
      const finish = async (st) => {
        try {
          if (signal.aborted || drawerClosed || !body.isConnected) return;
          if (st instanceof Error) throw st;
          if (st.aborted) {
            setDrawerAiBanner("hidden");
            ui.toast(t.stickersAiTagStopped);
            return;
          }
          if (st.lastError) throw new Error(st.lastError);
          const fresh = await ctx.invoke("item", [item.file]);
          if (signal.aborted || drawerClosed || !body.isConnected) return;
          editorRevision = data.revision = fresh.revision;
          if (!fresh.item || fresh.item.status === "blocked") {
            setDrawerAiBanner("error", t.stickersAiTagSingleBlocked);
            ui.toast(t.stickersAiTagSingleBlocked, "bad");
            return;
          }
          customInput.value = "";
          draftTags.splice(0, draftTags.length, ...fresh.item.tags);
          descInput.value = fresh.item.desc ?? "";
          avoidInput.value = fresh.item.avoid ?? "";
          draftTone = fresh.item.tone ?? "neutral";
          toneSeg.setValue(draftTone);
          draftPinned = fresh.item.pinned === true;
          pinnedCb.setChecked(draftPinned);
          cuesInput.value = fresh.item.cues.join(", ");
          savedMetadata = metadata();
          if (fresh.item.cues.length > 0) cuesFold.open = true;
          renderDraft();
          setDrawerAiBanner("done", t.stickersAiTagSingleDone);
          ui.toast(t.stickersAiTagSingleDone);
        } catch (e) {
          if (signal.aborted || drawerClosed) return;
          const msg = e instanceof Error ? e.message : t.stickersLoadError;
          setDrawerAiBanner("error", msg);
          ui.toast(msg, "bad");
        } finally {
          taggingThis = false;
          lock.dispose();
          if (!signal.aborted && !drawerClosed) {
            setSingleBtnLabel(t.stickersAiTagSingle);
            aiSingleBtn.disabled = data.autoTagAvailable === false || data.autoTagStatus?.running === true || item.missing;
          }
        }
      };
      try {
        const st = await ctx.invoke("autoTagStart", [{ mode: "single", file: item.file, overwrite: true }]);
        if (signal.aborted || drawerClosed) {
          lock.dispose();
          if (!signal.aborted) renderAutoTagState(st);
          return;
        }
        data.autoTagStatus = st;
        if (st.running && st.mode !== "single") {
          await finish(new Error(t.stickersAiTagBusy));
        } else if (st.running) {
          onSingleDone = (result) => {
            void finish(result);
          };
        } else {
          await finish(st);
        }
        if (!signal.aborted) renderAutoTagState(st);
      } catch (e) {
        await finish(e instanceof Error ? e : new Error(t.stickersSaveError));
      }
    }
    async function runStatusOp(op) {
      if (busy || taggingThis || signal.aborted) return;
      if (customInput.value.trim()) commitInputTags();
      if (customInput.value.trim()) return;
      const dirty = metadata() !== savedMetadata;
      if (dirty && !await confirmChange(ctx, {
        title: t.stickersSave,
        body: `${t.stickersSave} \u2192 ${op === "block" ? t.stickersBlockBtn : item.status === "blocked" ? t.stickersRestoreBtn : t.stickersPromoteBtn}`
      })) return;
      if (signal.aborted || drawerClosed) return;
      busy = true;
      const lock = lockEditor();
      try {
        if (dirty) await saveMetadata();
        if (signal.aborted || drawerClosed) return;
        if (op === "promote") {
          await ctx.invoke("promote", [editorRevision, [item.file], folderMoveSelect.value]);
        } else {
          await ctx.invoke("block", [editorRevision, [item.file]]);
        }
        if (signal.aborted) return;
        if (!drawerClosed) activeDrawer?.dispose();
        ui.toast(t.stickersSaved);
        await fetchList(state.page);
      } catch (e) {
        if (!signal.aborted) ui.toast((dirty && metadata() === savedMetadata ? t.metadataSaved + " " : "") + (e instanceof Error ? e.message : t.stickersSaveError), "bad");
      } finally {
        busy = false;
        lock.dispose();
      }
    }
    async function saveMetadata() {
      const cues = cuesInput.value.split(/[,，]/).map((s) => s.trim().normalize("NFC")).filter(Boolean);
      const saved = await ctx.invoke("save", [editorRevision, item.file, {
        tags: draftTags,
        cues,
        desc: descInput.value,
        avoid: avoidInput.value,
        tone: draftTone,
        pinned: draftPinned
      }]);
      if (signal.aborted) return;
      if (!drawerClosed) {
        editorRevision = data.revision = saved.revision;
        savedMetadata = metadata();
      }
    }
    async function submitSave() {
      if (busy || taggingThis || signal.aborted) return;
      if (customInput.value.trim()) commitInputTags();
      if (customInput.value.trim()) return;
      busy = true;
      const lock = lockEditor();
      try {
        if (metadata() !== savedMetadata) await saveMetadata();
        if (signal.aborted || drawerClosed) return;
        const targetFolder = folderMoveSelect.value;
        if (item.status === "library" && !item.missing && targetFolder !== item.folder) {
          await ctx.invoke("moveSticker", [editorRevision, item.file, targetFolder]);
          if (signal.aborted) return;
        }
        if (!drawerClosed) activeDrawer?.dispose();
        ui.toast(t.stickersSaved);
        await fetchList(state.page);
      } catch (e) {
        if (!signal.aborted) ui.toast((metadata() === savedMetadata ? t.metadataSaved + " " : "") + (e instanceof Error ? e.message : t.stickersSaveError), "bad");
      } finally {
        busy = false;
        lock.dispose();
      }
    }
    const metadata = () => JSON.stringify([draftTags, descInput.value, avoidInput.value, draftTone, draftPinned, cuesInput.value]);
    let savedMetadata = metadata();
    let editorRevision = data.revision;
    editorDirty = () => !!customInput.value.trim() || folderMoveSelect.value !== initialMoveFolder || metadata() !== savedMetadata;
    renderDraft();
    activeDrawer = panelDrawer(ctx, t.stickersEditTitle, body, () => {
      drawerClosed = true;
      editorDirty = void 0;
    });
  }
  ctx.guardLeave(() => editorDirty?.() || settingsDirty() ? t.stickersLeaveGuard : null);
  render();
  void hydrateThumbs();
}
var client_default = {
  panels: {
    channels: { mount: mountChannels },
    stickers: { mount: mountStickers },
    tuning: { mount: mountTuning }
  }
};
export {
  client_default as default
};
