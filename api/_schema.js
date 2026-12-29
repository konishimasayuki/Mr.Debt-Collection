// テーブルの定義。何度実行しても同じ結果になるように書く(IF NOT EXISTS)。
// 金額はすべて円の整数。小数は使わない。日付は日付型。

const STATEMENTS = [

  // ── 債権会社(設定タブで足せる)──────────────────
  // 譲渡会社と譲渡先で同じ会社を選ぶこともあるので、種別で分けずに1つの表にする
  `CREATE TABLE IF NOT EXISTS company (
     id         serial PRIMARY KEY,
     name       text NOT NULL UNIQUE,
     note       text,
     active     boolean NOT NULL DEFAULT true,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,

  // 債権会社の連絡先。請求書の宛先（左上）に刷るため
  `ALTER TABLE company ADD COLUMN IF NOT EXISTS zip text`,
  `ALTER TABLE company ADD COLUMN IF NOT EXISTS address text`,
  `ALTER TABLE company ADD COLUMN IF NOT EXISTS tel text`,
  `ALTER TABLE company ADD COLUMN IF NOT EXISTS contact text`,

  // ── テナントタグ(設定タブで足せる)──────────────────
  // その契約をどの販売店が扱ったか（エンジン・スリーエイト など）。顧客1人に1つ付ける。
  // 債権会社（company）とは別。あちらは債権を譲った・受けた会社で、請求書の宛先になる
  `CREATE TABLE IF NOT EXISTS tenant (
     id         serial PRIMARY KEY,
     name       text NOT NULL UNIQUE,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  // はじめの2つ。**1つも無いときだけ**入れる。
  // この一式は何度でも流れるので、無条件に入れると、名前を変えたり消したりしたタグが戻ってしまう
  `INSERT INTO tenant (name)
   SELECT x FROM unnest(ARRAY['エンジン','スリーエイト']) WITH ORDINALITY AS t(x, n)
    WHERE NOT EXISTS (SELECT 1 FROM tenant) ORDER BY n
   ON CONFLICT (name) DO NOTHING`,

  // ── 設定(台帳ごとに1つずつ持つ値)──────────────────
  // 請求書の発行者のように、テナント（この台帳を使う会社）ごとに変える値を置く。
  // 1つの鍵に1つの値。値の形は鍵ごとに決める（jsonb）
  `CREATE TABLE IF NOT EXISTS setting (
     key        text PRIMARY KEY,
     value      jsonb NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now(),
     updated_by text
   )`,

  // ── 顧客(契約)────────────────────────────
  `CREATE TABLE IF NOT EXISTS customer (
     id              serial PRIMARY KEY,
     name            text NOT NULL,
     kana            text,
     gender          text,
     birthday        date,
     zip             text,                             -- 郵便番号 123-4567
     address         text,
     tel             text,
     email           text,
     contract_date   date,
     car             text,
     assignor_id     integer REFERENCES company(id),   -- 債権譲渡会社
     assignee_id     integer REFERENCES company(id),   -- 債権譲渡先
     monthly_amount  integer NOT NULL CHECK (monthly_amount > 0),
     term_count      integer NOT NULL DEFAULT 48 CHECK (term_count > 0),
     pay_day         integer NOT NULL DEFAULT 27 CHECK (pay_day BETWEEN 1 AND 31),
     start_date      date NOT NULL,
     total_amount    integer NOT NULL,
     memo            text,
     -- 取引の状態。値は今も「回収」のまま(車両を引き上げて終わり。督促も請求もしない)。
     -- 画面での呼び名は「引き上げ」にしている。値そのものは変えていない(移行が要らないように)。
     -- 完済はここに入れない。入金から決まるものなので、二重に持つとずれる。
     -- 取引の状態。
     --   通常          … ふだんどおり請求する
     --   エンジンストップ … 車は止めたが、取引は続く。督促も請求もそのまま
     --   回収          … 車を引き上げて終わり。督促も請求もしない
     -- 画面では '回収' を「車両引き上げ」と呼ぶ（値は移行を避けてそのまま）。
     -- 完済はここに入れない。入金から決まるものなので、二重に持つとずれる。
     status          text NOT NULL DEFAULT '通常'
                     CHECK (status IN ('通常','エンジンストップ','回収')),
     status_date     date,                             -- 引き上げた日
     -- 口座振替（自動引き落とし）の手続きの状態。全員まず「未申込」。
     debit_state     text NOT NULL DEFAULT '未申込'
                     CHECK (debit_state IN ('未申込','口座振替申込','口座振替開始','口座振替停止')),
     debit_date      date,                             -- 申込日 / 開始日
     -- ボーナス払い。月は複数選べる（例 {7,12}）。日と金額は共通
     bonus_months    integer[],
     bonus_day       integer CHECK (bonus_day BETWEEN 1 AND 31),
     bonus_amount    integer CHECK (bonus_amount > 0),
     -- ボーナス払いを始める月。契約の途中から賞与を入れる方がいる。
     -- 空なら契約の初回から（選んだ月が来るたびに作る）。
     bonus_start     date,
     -- ボーナスを何回ぶん作るか。空なら契約の期間に入るだけ全部。
     -- 「7月と12月だが、賞与は6回ぶんだけ」という契約があるため。
     bonus_count     integer CHECK (bonus_count > 0),
     -- 連帯保証人。本人と連絡が取れないときに頼る相手。
     -- 緊急連絡先と分けて持つ（保証人は債務を負う人、緊急連絡先はそうではない）
     guarantor_name      text,
     guarantor_address   text,
     guarantor_tel       text,
     guarantor_relation  text,                         -- 間柄（父・母・兄 など）
     -- 緊急連絡先
     emergency_name      text,
     emergency_address   text,
     emergency_tel       text,
     emergency_relation  text,
     -- 本人の勤務先。自宅の電話に出ないときに頼る先。
     -- 間柄は持たない（本人の勤め先なので、間柄という考え方が無い）
     work_name           text,
     work_address        text,
     work_tel            text,
     -- 目印。気にかけている顧客を、一覧のいちばん上に出す。
     -- 誰の目印かは分けない。全員で同じ台帳を見ているので、
     -- 人ごとに分けると「あの人に目印を付けたはずなのに出ない」が起きる
     pinned          boolean NOT NULL DEFAULT false,
     pinned_at       timestamptz,                      -- 付けた順に並べるため
     is_test         boolean NOT NULL DEFAULT false,   -- 動作を試すための顧客
     archived        boolean NOT NULL DEFAULT false,
     created_at      timestamptz NOT NULL DEFAULT now(),
     updated_at      timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS customer_kana_idx ON customer (kana)`,
  // すでに作ってあるデータベースにも足す（列を増やしたときはここに書く）
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT '通常'`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS status_date date`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS debit_state text NOT NULL DEFAULT '未申込'`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS debit_date date`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS bonus_months integer[]`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS bonus_day integer`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS bonus_amount integer`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS bonus_start date`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS bonus_count integer`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS guarantor_name text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS guarantor_address text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS guarantor_tel text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS guarantor_relation text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS emergency_name text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS emergency_address text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS emergency_tel text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS emergency_relation text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS work_name text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS work_address text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS work_tel text`,
  // テナントタグ。空なら「未設定」。使われているタグは消せない（api/tenants.js と外部キーの両方で止める）
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS tenant_id integer REFERENCES tenant(id)`,
  // 支払い金額の決まり（api/_kimari.js）。空なら毎月の金額（monthly_amount）と同じ
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS amount_even integer`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS amount_odd integer`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS amount_first integer`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS amount_last integer`,
  // 郵便番号。空のままでもよい（空なら住所から逆に引いて画面に出す）
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS zip text`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false`,
  `ALTER TABLE customer ADD COLUMN IF NOT EXISTS pinned_at timestamptz`,
  `CREATE INDEX IF NOT EXISTS customer_pinned_idx ON customer (pinned, pinned_at)`,
  // 制約はあとから足す。すでに列がある場合は CHECK が付いていないため
  `DO $$
   DECLARE c text;
   BEGIN
     -- すでに作ってあるデータベースの決まりを、エンジンストップぶんまで広げる。
     -- 古い決まりのままだと、エンジンストップにできない。
     --
     -- **名前で探さない。**表を作ったときに付いた自動の名前
     -- （customer_status_check）と、あとから足した名前（customer_status_ck）が
     -- あり、データベースによってどちらかになっている。
     -- 中身で探して、エンジンストップの入っていないものを外す
     -- （payment の source と同じ直し方）。
     FOR c IN SELECT conname FROM pg_constraint
               WHERE conrelid='customer'::regclass AND contype='c'
                 AND pg_get_constraintdef(oid) LIKE '%status%'
                 AND pg_get_constraintdef(oid) NOT LIKE '%エンジンストップ%' LOOP
       EXECUTE format('ALTER TABLE customer DROP CONSTRAINT %I', c);
     END LOOP;
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='customer_status_ck') THEN
       ALTER TABLE customer ADD CONSTRAINT customer_status_ck
         CHECK (status IN ('通常','エンジンストップ','回収'));
     END IF;
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='customer_debit_ck') THEN
       ALTER TABLE customer ADD CONSTRAINT customer_debit_ck
         CHECK (debit_state IN ('未申込','口座振替申込','口座振替開始','口座振替停止'));
     END IF;
   END $$`,

  // ── 支払予定 ────────────────────────────
  // 契約登録時に回数ぶん自動生成する。期日は固定で、約束では動かさない。
  // kind でボーナス払いを分ける。通常とボーナスで回次(no)は別に数える
  // （「全48回 + ボーナス4回」と数えるため）。
  `CREATE TABLE IF NOT EXISTS schedule (
     id             serial PRIMARY KEY,
     customer_id    integer NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
     no             integer NOT NULL CHECK (no > 0),
     kind           text NOT NULL DEFAULT '通常' CHECK (kind IN ('通常','ボーナス')),
     due_date       date NOT NULL,
     planned_amount integer NOT NULL CHECK (planned_amount > 0),
     state          text NOT NULL DEFAULT '未入金'
                    CHECK (state IN ('未入金','一部入金','入金済み')),
     -- 督促の連絡をしたか。回ごとに持つ。
     -- 顧客ごとに持つと、次の月になっても「督促済み」のままになり、
     -- かけ忘れた人が分からなくなる。回が変われば、また「未督促」から始まる。
     dunned_at      timestamptz,
     dunned_count   integer NOT NULL DEFAULT 0,
     dunned_by      text,
     -- 督促の記録を取り消した時刻。取り消しても日付と回数は消さずに残す。
     -- 押し間違いを元に戻せるようにするため。ここに時刻が入っていれば「未督促」。
     dunned_undone_at timestamptz,
     UNIQUE (customer_id, kind, no)
   )`,
  `CREATE INDEX IF NOT EXISTS schedule_due_idx ON schedule (due_date)`,
  // すでに作ってあるデータベースにも足す
  `ALTER TABLE schedule ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT '通常'`,
  `ALTER TABLE schedule ADD COLUMN IF NOT EXISTS dunned_at timestamptz`,
  `ALTER TABLE schedule ADD COLUMN IF NOT EXISTS dunned_count integer NOT NULL DEFAULT 0`,
  `ALTER TABLE schedule ADD COLUMN IF NOT EXISTS dunned_by text`,
  `ALTER TABLE schedule ADD COLUMN IF NOT EXISTS dunned_undone_at timestamptz`,
  // 一意の決まりを (customer_id, no) から (customer_id, kind, no) へ移す。
  // 移さないと、ボーナス1回目と通常1回目がぶつかって入らない。
  `DO $$
   DECLARE c text;
   BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='schedule_kind_ck') THEN
       ALTER TABLE schedule ADD CONSTRAINT schedule_kind_ck
         CHECK (kind IN ('通常','ボーナス'));
     END IF;
     SELECT conname INTO c FROM pg_constraint
      WHERE conrelid='schedule'::regclass AND contype='u'
        AND pg_get_constraintdef(oid) = 'UNIQUE (customer_id, no)';
     IF c IS NOT NULL THEN
       EXECUTE format('ALTER TABLE schedule DROP CONSTRAINT %I', c);
     END IF;
     IF NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conrelid='schedule'::regclass AND contype='u'
                       AND pg_get_constraintdef(oid) = 'UNIQUE (customer_id, kind, no)') THEN
       ALTER TABLE schedule ADD CONSTRAINT schedule_customer_kind_no_key
         UNIQUE (customer_id, kind, no);
     END IF;
   END $$`,

  // ── 入金 ─────────────────────────────
  // source で CSV と手動を分ける(画面で行の背景を変えるため)。
  // import_key は二重取込を弾く鍵。CSVの付番は重複しうるので、
  // 日付+付番+金額+同一ファイル内の連番で作る。
  `CREATE TABLE IF NOT EXISTS payment (
     id           serial PRIMARY KEY,
     customer_id  integer REFERENCES customer(id) ON DELETE SET NULL,
     paid_on      date NOT NULL,
     amount       integer NOT NULL CHECK (amount > 0),
     method       text NOT NULL DEFAULT '振込'
                  CHECK (method IN ('振込','現金','その他')),
     -- どこから来た入金か。画面で行の色を変えるためと、出所をたどるため
     source       text NOT NULL DEFAULT '手動' CHECK (source IN ('CSV','手動','銀行')),
     ref_no       text,
     payer_name   text,
     memo         text,
     import_key   text UNIQUE,
     -- 入金種類。'通常'(月額)か'ボーナス'を選んで入れた入金は、その種類の回にだけ充てる。
     -- 空なら期日の古い順に種類を問わず充てる（CSV取り込みなど）
     alloc_kind   text,
     recorded_by  text NOT NULL,
     created_at   timestamptz NOT NULL DEFAULT now(),
     updated_at   timestamptz NOT NULL DEFAULT now()
   )`,
  // 列を足すのは索引より先（上の schedule_memo と同じ理由）
  `ALTER TABLE payment ADD COLUMN IF NOT EXISTS alloc_kind text`,
  // すでに作ってあるデータベースの決まりを、銀行APIぶんまで広げる。
  // 古い決まりのままだと、銀行から取り込んだ入金が入らない
  `DO $$
   DECLARE c text;
   BEGIN
     SELECT conname INTO c FROM pg_constraint
      WHERE conrelid='payment'::regclass AND contype='c'
        AND pg_get_constraintdef(oid) LIKE '%source%'
        AND pg_get_constraintdef(oid) NOT LIKE '%銀行%';
     IF c IS NOT NULL THEN
       EXECUTE format('ALTER TABLE payment DROP CONSTRAINT %I', c);
     END IF;
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='payment_source_ck') THEN
       ALTER TABLE payment ADD CONSTRAINT payment_source_ck
         CHECK (source IN ('CSV','手動','銀行'));
     END IF;
   END $$`,
  `CREATE INDEX IF NOT EXISTS payment_paid_idx ON payment (paid_on DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS payment_customer_idx ON payment (customer_id, paid_on)`,

  // ── 充当 ─────────────────────────────
  // 1件の入金を複数の回へ按分できるようにする。残高は Σ充当額 で出す。
  `CREATE TABLE IF NOT EXISTS allocation (
     id          serial PRIMARY KEY,
     payment_id  integer NOT NULL REFERENCES payment(id) ON DELETE CASCADE,
     schedule_id integer REFERENCES schedule(id) ON DELETE SET NULL,
     amount      integer NOT NULL CHECK (amount > 0)
   )`,
  `CREATE INDEX IF NOT EXISTS allocation_payment_idx ON allocation (payment_id)`,
  `CREATE INDEX IF NOT EXISTS allocation_schedule_idx ON allocation (schedule_id)`,

  // ── 入金約束(カレンダーから足す)───────────────
  // 1回ぶんに何件でも足せる(3日後に半分・5日後に残り、が日常のため)。
  // until_time が NULL なら終日。
  `CREATE TABLE IF NOT EXISTS promise (
     id           serial PRIMARY KEY,
     customer_id  integer NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
     promised_on  date NOT NULL,
     until_time   time,
     schedule_no  integer,
     amount       integer NOT NULL CHECK (amount > 0),
     memo         text,
     done         boolean NOT NULL DEFAULT false,
     created_by   text NOT NULL,
     created_at   timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS promise_customer_idx ON promise (customer_id, promised_on)`,

  // ── 回ごとのメモ(支払いの記録の各回の下に出る)────────
  // ── 電話の記録 ───────────────────────────
  // 顧客ページのカレンダーの電話ボタンを押した記録。押した日の電話の印を赤くするために使う。
  // 同じ日に何度かけてもよい（1回ごとに1行）。中身の文は「この顧客についてのメモ」にも足す
  `CREATE TABLE IF NOT EXISTS call_log (
     id          serial PRIMARY KEY,
     customer_id integer NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
     call_date   date NOT NULL,
     called_at   timestamptz NOT NULL DEFAULT now(),
     result      text NOT NULL DEFAULT '繋がらず',
     created_by  text NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS call_log_customer_idx ON call_log (customer_id, call_date)`,

  // 入金約束を入れた・動かした・取り消したときに自動で1行足す。
  // 記録(event)と違って、あとから直せるし消せる。
  `CREATE TABLE IF NOT EXISTS schedule_memo (
     id          serial PRIMARY KEY,
     customer_id integer NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
     schedule_no integer NOT NULL CHECK (schedule_no > 0),
     kind        text NOT NULL DEFAULT '通常' CHECK (kind IN ('通常','ボーナス')),
     text        text NOT NULL,
     auto        boolean NOT NULL DEFAULT false,   -- 約束などから自動で入ったもの
     promise_id  integer REFERENCES promise(id) ON DELETE SET NULL,  -- どの約束の写しか
     created_by  text NOT NULL,
     created_at  timestamptz NOT NULL DEFAULT now(),
     updated_at  timestamptz NOT NULL DEFAULT now()
   )`,
  // すでに作ってあるデータベースにも足す。
  // 列を足す文は、その列を使う索引よりも必ず先に置く。
  // 索引は名前がすでにあっても中の列を先に見るので、
  // 足す前に索引を作ろうとすると「列が無い」で止まり、足す文まで届かない。
  `ALTER TABLE schedule_memo ADD COLUMN IF NOT EXISTS promise_id integer
     REFERENCES promise(id) ON DELETE SET NULL`,
  // 回の種類。通常とボーナスで回次の番号がぶつかるので、
  // どちらの回のメモかをこの列で分ける（古い分はすべて通常）
  `ALTER TABLE schedule_memo ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT '通常'`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='schedule_memo_kind_ck') THEN
       ALTER TABLE schedule_memo ADD CONSTRAINT schedule_memo_kind_ck
         CHECK (kind IN ('通常','ボーナス'));
     END IF;
   END $$`,
  `CREATE INDEX IF NOT EXISTS schedule_memo_idx
     ON schedule_memo (customer_id, schedule_no, kind, id DESC)`,
  `CREATE INDEX IF NOT EXISTS schedule_memo_promise_idx
     ON schedule_memo (promise_id)`,

  // ── 銀行口座(APIで明細を取りに行く先)────────────
  // 銀行ごとの違いは api/_banks.js の差し込み口に閉じ込める。
  // ここに置くのは「どこから取るか」と「どこまで取ったか」だけ。
  // 合鍵(接続の鍵)はここには入れない。環境変数に置く。
  `CREATE TABLE IF NOT EXISTS bank_account (
     id           serial PRIMARY KEY,
     bank_name    text NOT NULL,              -- 画面に出す銀行名
     branch       text,                       -- 支店名
     last4        text,                       -- 口座番号の下4桁(見分けるためだけ)
     kind         text NOT NULL,              -- どの差し込み口を使うか
     api_ref      text,                       -- 銀行側の口座の識別子
     active       boolean NOT NULL DEFAULT true,
     last_ok_at   timestamptz,                -- 最後に取れた時刻
     last_error   text,                       -- 最後に失敗した理由(取れたら消す)
     created_at   timestamptz NOT NULL DEFAULT now(),
     updated_at   timestamptz NOT NULL DEFAULT now()
   )`,

  // ── 銀行から取ってきた明細(人が確かめる前の置き場)──────
  // 取ってきただけでは入金にしない。必ず人が確認画面を通してから入金にする。
  // 間違った人に入った入金は、黙って入ると誰も気づかないため。
  `CREATE TABLE IF NOT EXISTS bank_txn (
     id          serial PRIMARY KEY,
     account_id  integer NOT NULL REFERENCES bank_account(id) ON DELETE CASCADE,
     -- 銀行側の取引通番。二重に取ってこないための鍵。
     -- 通番を出さない銀行のときは、日付|金額|振込人|同日連番 で作る
     txn_id      text NOT NULL,
     paid_on     date NOT NULL,
     amount      integer NOT NULL CHECK (amount > 0),
     payer_name  text,
     ref_no      text,
     raw         text,                        -- 銀行が返した中身(そのまま)
     -- 未確認 … 取ってきたが、まだ人が見ていない
     -- 取込済み … 入金にした / 見送り … 人が「これは入金ではない」と決めた
     state       text NOT NULL DEFAULT '未確認'
                 CHECK (state IN ('未確認','取込済み','見送り')),
     payment_id  integer REFERENCES payment(id) ON DELETE SET NULL,
     fetched_at  timestamptz NOT NULL DEFAULT now(),
     decided_at  timestamptz,
     decided_by  text,
     UNIQUE (account_id, txn_id)
   )`,
  `CREATE INDEX IF NOT EXISTS bank_txn_state_idx
     ON bank_txn (state, paid_on DESC, id DESC)`,

  // ── 取り込んだCSVの原本 ────────────────────
  // 「この入金は本当にCSVにあったのか」を、あとから確かめられるようにする。
  // 残さないと、銀行から落とし直すしかない。
  //
  // 外の置き場は使わず、ここに入れる（debug_image と同じ考え方）。
  // 置き場を増やすと設定と料金がもう1つ増え、動かなくなったときに原因が分かりにくい。
  //
  // **文字を直さず、銀行が作ったバイトのまま**入れる。
  // 画面では Shift_JIS を UTF-8 に直して読んでいるが、直したものを残すと
  // それは原本ではない。落とし直したときに銀行の出力と1バイトも違わないようにする。
  `CREATE TABLE IF NOT EXISTS import_file (
     id          serial PRIMARY KEY,
     name        text,                       -- 落としたときのファイル名
     bytes       bytea NOT NULL,             -- 銀行が作ったそのまま
     size        integer NOT NULL CHECK (size > 0),
     -- 中身から作る指紋。同じファイルを二度置かないためと、
     -- 「すり替わっていないか」を確かめるため
     sha256      text NOT NULL UNIQUE,
     rows_in     integer,                    -- このファイルから取り込んだ件数
     uploaded_by text NOT NULL,
     created_at  timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS import_file_idx ON import_file (id DESC)`,
  // どの入金が、どのファイルから来たか。
  // 列を足す文は、その列を使う索引よりも必ず先に置く
  `ALTER TABLE payment ADD COLUMN IF NOT EXISTS import_file_id integer
     REFERENCES import_file(id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS payment_import_file_idx ON payment (import_file_id)`,

  // ── 名寄せ辞書(CSVの振込人名 → 顧客)──────────────
  // 取り込まない振込人。ここに入れた名前は、CSVでも銀行でも毎回外す。
  // 会社の口座間の振替や、手数料の戻しなど、お客様の入金ではないもの。
  // 顧客に結び付けない（顧客とは関係のない入金なので）。
  `CREATE TABLE IF NOT EXISTS payer_exclude (
     id              serial PRIMARY KEY,
     normalized_name text NOT NULL UNIQUE,
     raw_name        text NOT NULL,
     memo            text,
     created_by      text NOT NULL,
     created_at      timestamptz NOT NULL DEFAULT now()
   )`,

  `CREATE TABLE IF NOT EXISTS payer_alias (
     id              serial PRIMARY KEY,
     normalized_name text NOT NULL UNIQUE,
     customer_id     integer NOT NULL REFERENCES customer(id) ON DELETE CASCADE,
     created_by      text NOT NULL,
     created_at      timestamptz NOT NULL DEFAULT now()
   )`,

  // ── 記録(追記のみ)──────────────────────
  // 誰が何をいつしたかを消せないようにする。訂正は「取消」を足して表す。
  `CREATE TABLE IF NOT EXISTS event (
     id          bigserial PRIMARY KEY,
     customer_id integer REFERENCES customer(id) ON DELETE CASCADE,
     payment_id  integer,
     occurred_at timestamptz NOT NULL DEFAULT now(),
     recorded_by text NOT NULL,
     kind        text NOT NULL,
     text        text NOT NULL,
     memo        text
   )`,
  `CREATE INDEX IF NOT EXISTS event_customer_idx ON event (customer_id, id DESC)`,

  // 動作を試すための顧客(is_test)の記録だけは、片づけられるようにする。
  // 顧客の行より先に記録を消すこと。顧客を消してから消すと、
  // ここの EXISTS がもう当たらず、追記のみに引っかかる。
  //
  // 入金が1件も無い顧客の記録も、片づけられるようにする。
  // 追記のみにしているのは「お金の跡を消させない」ため。
  // 1円も受け取っていない顧客には、守るべきお金の跡がない。
  // 登録し間違えた顧客を、いつまでも一覧に残さずに済むようにする。
  `CREATE OR REPLACE FUNCTION event_append_only() RETURNS trigger AS $$
   BEGIN
     IF TG_OP = 'DELETE' AND OLD.customer_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM customer
                     WHERE id = OLD.customer_id AND is_test) THEN
       RETURN OLD;
     END IF;
     IF TG_OP = 'DELETE' AND OLD.customer_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM customer WHERE id = OLD.customer_id)
        AND NOT EXISTS (SELECT 1 FROM payment
                         WHERE customer_id = OLD.customer_id) THEN
       RETURN OLD;
     END IF;
     RAISE EXCEPTION '記録は追記のみです。訂正は「取消」を足してください。';
   END;
   $$ LANGUAGE plpgsql`,
  `DROP TRIGGER IF EXISTS event_no_update ON event`,
  `CREATE TRIGGER event_no_update BEFORE UPDATE OR DELETE ON event
     FOR EACH ROW EXECUTE FUNCTION event_append_only()`,

  // ── デバッグ依頼 ───────────────────────────
  // 使っていて困ったことを、画面からそのまま出せるようにする。
  // 台帳の数字とは関わりが無いので、顧客や入金とは結び付けない。
  // 消せる（記録 event と違って追記のみにしない）。
  // 顧客の名前が写り込んだ画像を間違えて上げたとき、消せないと困る。
  `CREATE TABLE IF NOT EXISTS debug_ticket (
     id         serial PRIMARY KEY,
     title      text NOT NULL,
     body       text,
     state      text NOT NULL DEFAULT '未対応'
                CHECK (state IN ('未対応','対応中','直した')),
     created_by text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS debug_ticket_idx ON debug_ticket (id DESC)`,

  // 返信。依頼を消したら一緒に消える
  `CREATE TABLE IF NOT EXISTS debug_message (
     id         serial PRIMARY KEY,
     ticket_id  integer NOT NULL REFERENCES debug_ticket(id) ON DELETE CASCADE,
     body       text,
     created_by text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS debug_message_idx ON debug_message (ticket_id, id)`,

  // 画像。外の置き場を使わず、ここに入れる。
  // 置き場を増やすと設定と料金がもう1つ増え、動かなくなったときの原因が分かりにくい。
  // 画面側で長辺1600pxまで小さくしてから送るので、1枚は数百KBに収まる。
  // thumb は一覧に並べる小さい版（長辺320px）。一覧で原寸を何枚も読ませない。
  // message_id が NULL なら依頼そのものに付いた画像、入っていれば返信の画像。
  `CREATE TABLE IF NOT EXISTS debug_image (
     id         serial PRIMARY KEY,
     ticket_id  integer NOT NULL REFERENCES debug_ticket(id) ON DELETE CASCADE,
     message_id integer REFERENCES debug_message(id) ON DELETE CASCADE,
     mime       text NOT NULL,
     name       text,
     bytes      bytea NOT NULL,
     thumb      bytea NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS debug_image_idx ON debug_image (ticket_id, id)`,
  // ── エンジンから届いた緊急連絡先・勤務先（お客様がフォームで入れたもの）──
  // エンジンの納車段取り（ローンがホールディングスの車）で発行したフォームに、
  // お客様が入れた内容がここに届く（api/intake-contact.js）。
  // 同じお名前の顧客が1人だけいれば、届いたその場でその方に入れる（customer_id・applied_at が入る）。
  // いなければ（納車前は台帳にまだいないことが多い）預かっておき、
  // 顧客を登録したときに、空いている欄へ入れる（api/customers.js）。
  // 同じお名前が2人以上いるときは、間違った方に入れないよう預かったままにする。
  // token はエンジンのフォームの番号。同じものが2度届いても1件にする（送り直し）
  `CREATE TABLE IF NOT EXISTS contact_inbox (
     id                  serial PRIMARY KEY,
     token               text NOT NULL UNIQUE,
     name                text NOT NULL,
     name_key            text NOT NULL,
     car                 text,
     vin                 text,
     shop                text,
     emergency_name      text,
     emergency_relation  text,
     emergency_tel       text,
     emergency_address   text,
     work_name           text,
     work_tel            text,
     work_address        text,
     received_at         timestamptz NOT NULL DEFAULT now(),
     customer_id         integer REFERENCES customer(id) ON DELETE SET NULL,
     applied_at          timestamptz,
     superseded          boolean NOT NULL DEFAULT false,
     note                text
   )`,
  `CREATE INDEX IF NOT EXISTS contact_inbox_key_idx ON contact_inbox (name_key, received_at DESC)`,
  // 2026-12：届くものが「分割購入申込書」になった。全部の項目（application）と車の表示（car_info）をそのまま残し、
  // 顧客ページで見られるようにする。台帳の欄には空いている所だけ入れる（filled＝入れた列）。
  // 今の値と違った所で「今の値のまま」を選んだものは kept（{列: そのときの申込書の値}）に覚え、同じ値ならもう聞かない
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS application jsonb`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS car_info jsonb`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS filled text[]`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS kept jsonb NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS zip text`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS address text`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS guarantor_name text`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS guarantor_relation text`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS guarantor_tel text`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS guarantor_address text`,
  // エンジンの設定「🧪 テスト」から出した URL の分。動作を試すための顧客（is_test）にだけ結びつける
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false`,
  // 2026-12：顧客一覧の「預かり中の申込書」で「不要」にしたもの（いつ・だれが）。預かり中に出さず、顧客を登録しても入れない。
  // 消さずに残すので、「入れ直し済み・不要」から戻せる
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS dropped_at timestamptz`,
  `ALTER TABLE contact_inbox ADD COLUMN IF NOT EXISTS dropped_by text`,
];

export { STATEMENTS };
