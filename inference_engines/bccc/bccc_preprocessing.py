"""BCCC fold preprocessing extracted from 02_BCCC_split_preprocessing.ipynb.

The numerical definitions and schema rules below are copied without behavioral
changes from source code cells 1 and 7 (zero-based notebook cell indices).
The CLI fits preprocessing only. Import this module before loading its joblib
artifacts; no custom class is serialized from __main__.
"""
from pathlib import Path
from collections import Counter
from decimal import Decimal, InvalidOperation, localcontext
from functools import lru_cache
import argparse, ast, csv, gc, hashlib, importlib.metadata as md
import json, math, os, re, subprocess, sys, time
from datetime import datetime, timezone
import joblib
import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.impute import SimpleImputer
from sklearn.utils.validation import check_is_fitted

SOURCE_NOTEBOOK_SHA256 = 'cb316e43f1648af8e9c69135a2e91dea1b70b0b94bdc3b40df030222d80e794b'
SAVED_ENVIRONMENT = {'Python': '3.14.3', 'numpy': '2.4.1', 'pandas': '2.3.3', 'scikit-learn': '1.8.0', 'scipy': '1.16.3', 'joblib': '1.5.3'}
EXPECTED_SOURCE_COLUMNS = ('Unnamed: 0', 'address', 'hash', 'flag', 'length_to', 'block_number', 'gas_used', 'index', 'gas_efficiency', 'value', 'chain_id', 'total_gas_cost', 'event_activity_flag', 'effective_gas_price', 'cumulative_gas_used', 'is_same_address', 'gas_price_ratio', 'token_transfer_amount', 'length_log', 'erc_20_TokenAddress', 'erc_20_TokenName', 'erc_20_TokenSymbol', 'erc_20_Name_Length', 'erc_20_Symbol_Length', 'erc_20_Name_Uppercase_Ratio', 'erc_20_Symbol_Is_Uppercase', 'erc_20_Name_Contains_Token', 'erc_20_Symbol_Contains_XYZ', 'erc_20_Symbol_Starts_With_X', 'erc_20_Name_Starts_With_The', 'erc_20_Name_Num_Words', 'erc_20_Name_Has_Special', 'erc_20_Symbol_Has_Special', 'erc_20_Name_Is_Alnum', 'erc_20_Symbol_Is_Alnum', 'erc_20_Name_Has_Digit', 'erc_20_Symbol_Has_Digit', 'erc_20_Symbol_Same_As_Name', 'erc_20_Symbol_End_Is_Digit', 'erc_20_Symbol_All_Same_Char', 'erc_20_Name_All_Same_Char', 'erc_20_TokenDivisor', 'erc_20_TokenQuantity', 'erc_20_Normalized_Quantity', 'erc_20_Log_Quantity', 'erc_20_Log_Normalized_Quantity', 'erc_20_Is_Zero_Divisor', 'erc_20_Decimals_Above_10', 'erc_20_Quantity_Is_Int', 'erc_20_Unique_Chars_Name', 'erc_20_Unique_Chars_Symbol', 'erc_20_Name_Lowercase_Count', 'erc_20_Symbol_Lowercase_Count', 'erc_20_Name_Num_Uppercase', 'erc_20_Symbol_Num_Uppercase', 'erc_20_Name_Entropy', 'erc_20_Symbol_Entropy', 'erc_721_TokenAddress', 'erc_721_TokenName', 'erc_721_TokenSymbol', 'erc_721_Name_Length', 'erc_721_Symbol_Length', 'erc_721_Name_Uppercase_Ratio', 'erc_721_Symbol_Is_Uppercase', 'erc_721_Name_Contains_Token', 'erc_721_Symbol_Contains_XYZ', 'erc_721_Name_Num_Words', 'erc_721_Name_Has_Special', 'erc_721_Symbol_Has_Special', 'erc_721_Name_Is_Alnum', 'erc_721_Symbol_Is_Alnum', 'erc_721_Name_Has_Digit', 'erc_721_Symbol_Has_Digit', 'erc_721_TokenQuantity', 'erc_721_Normalized_Quantity', 'erc_721_Log_Quantity', 'erc_721_Log_Normalized_Quantity', 'erc_721_Is_Zero_Divisor', 'erc_721_Quantity_Is_Int', 'erc_721_Unique_Chars_Name', 'erc_721_Unique_Chars_Symbol', 'erc_721_Name_Lowercase_Count', 'erc_721_Symbol_Lowercase_Count', 'erc_721_Name_Num_Uppercase', 'erc_721_Symbol_Num_Uppercase', 'erc_721_Name_Entropy', 'erc_721_Symbol_Entropy', 'source_row_number')
HEADER = list(EXPECTED_SOURCE_COLUMNS)
RAW_LOG_SOURCE='token_transfer_amount'
LOG_FEATURE='log1p_token_transfer_amount'
LOG_PRECISION=80
MAX_LOG_ADDITION_PRECISION=10000

METADATA=['source_row_number','block_number','index','address','hash','flag','Unnamed: 0']
assert set(METADATA)<=set(HEADER)
RAW_TOKEN={c for c in HEADER if re.fullmatch(r'erc_(20|721)_Token(Address|Name|Symbol)',c)}
API={'status','message','Error!','error','is_error'}
known_transaction={'length_to','gas_used','gas_efficiency','value','total_gas_cost','event_activity_flag','effective_gas_price',
    'cumulative_gas_used','is_same_address','gas_price_ratio','length_log','chain_id','token_transfer_amount'}
ERC_SUFFIXES={'Name_Length','Symbol_Length','Name_Uppercase_Ratio','Symbol_Is_Uppercase','Name_Contains_Token','Symbol_Contains_XYZ',
    'Symbol_Starts_With_X','Name_Starts_With_The','Name_Num_Words','Name_Has_Special','Symbol_Has_Special','Name_Is_Alnum',
    'Symbol_Is_Alnum','Name_Has_Digit','Symbol_Has_Digit','Symbol_Same_As_Name','Symbol_End_Is_Digit','Symbol_All_Same_Char',
    'Name_All_Same_Char','TokenDivisor','TokenQuantity','Normalized_Quantity','Log_Quantity','Log_Normalized_Quantity',
    'Is_Zero_Quantity','Is_Zero_Divisor','Decimals_Above_10','Quantity_Is_Int','Unique_Chars_Name','Unique_Chars_Symbol',
    'Name_Lowercase_Count','Symbol_Lowercase_Count','Name_Num_Uppercase','Symbol_Num_Uppercase','Name_Entropy','Symbol_Entropy'}
known_numeric=known_transaction|{p+s for p in ['erc_20_','erc_721_'] for s in ERC_SUFFIXES}
exclusion_reasons={}
for c in HEADER:
    if c=='flag':exclusion_reasons[c]='target; never a predictor'
    elif c=='source_row_number':exclusion_reasons[c]='stable source-row provenance; metadata only'
    elif c in {'block_number','index'}:exclusion_reasons[c]='chronological ordering only'
    elif c in {'address','hash'}:exclusion_reasons[c]='identifier; never a predictor; no wallet analysis performed'
    elif c.startswith('Unnamed:'):exclusion_reasons[c]='export-index metadata'
    elif c in RAW_TOKEN:exclusion_reasons[c]='raw ERC token address/name/symbol text; metadata, not numeric input'
    elif c=='chain_id':exclusion_reasons[c]='explicit exclusion for Ethereum-only initial baseline'
    elif c in API:exclusion_reasons[c]='API/error metadata; excluded, never restored'
    else:assert c in known_numeric, 'Undeclared predictor type: '+c
RAW_CANDIDATES=[c for c in HEADER if c not in exclusion_reasons]
CANDIDATES=[LOG_FEATURE if c==RAW_LOG_SOURCE else c for c in RAW_CANDIDATES]
assert RAW_LOG_SOURCE in RAW_CANDIDATES and RAW_LOG_SOURCE not in CANDIDATES
assert len(RAW_CANDIDATES)==len(CANDIDATES) and len(RAW_CANDIDATES)+len(exclusion_reasons)==len(HEADER)
feature_schema=pd.DataFrame([{'order':i,'raw_source_column':raw,'candidate_feature':out,'fixed_operation':'Decimal ln(1+x), then float64' if raw==RAW_LOG_SOURCE else 'exact Decimal parse, then float64'} for i,(raw,out) in enumerate(zip(RAW_CANDIDATES,CANDIDATES),1)])
assert set(CANDIDATES).isdisjoint(set(METADATA)|RAW_TOKEN|API|{'chain_id','token_transfer_amount'})
BINARY_SUFFIXES={'Symbol_Is_Uppercase','Name_Contains_Token','Symbol_Contains_XYZ','Symbol_Starts_With_X','Name_Starts_With_The',
    'Name_Has_Special','Symbol_Has_Special','Name_Is_Alnum','Symbol_Is_Alnum','Name_Has_Digit','Symbol_Has_Digit','Symbol_Same_As_Name',
    'Symbol_End_Is_Digit','Symbol_All_Same_Char','Name_All_Same_Char','Is_Zero_Quantity','Is_Zero_Divisor','Decimals_Above_10','Quantity_Is_Int'}
BINARY={c for c in CANDIDATES if c in {'is_same_address','event_activity_flag'} or re.sub(r'^erc_(20|721)_','',c) in BINARY_SUFFIXES}
NUMBER=re.compile(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?')
FLOAT_MAX=Decimal.from_float(sys.float_info.max)


def numeric_parse(raw,column):
    if not isinstance(raw,str):raise TypeError(f'{column}: expected raw text, received {type(raw).__name__}')
    s=raw.strip()
    if not s:return 'missing',None
    if column in BINARY and s.lower() in {'true','false'}:return 'finite',Decimal(int(s.lower()=='true'))
    try:value=Decimal(s)
    except (InvalidOperation,ValueError,OverflowError):return 'unparseable',None
    if not value.is_finite():return 'nonfinite',None
    if not NUMBER.fullmatch(s):return 'unparseable',None
    return 'finite',value

@lru_cache(maxsize=100000)
def decimal_log1p_nonnegative(value):
    """Fixed natural ln(1+x): exact Decimal addition, 80-significant-digit Decimal ln.

    Memoization is only of this fixed mathematical function; there are no learned
    parameters and no dependence on labels/windows. Decile 9 never calls it.
    """
    if not isinstance(value,Decimal) or not value.is_finite() or value<0:
        raise ValueError('log1p source must be a finite nonnegative Decimal')
    if value==0:return Decimal(0)
    addition_precision=max(LOG_PRECISION,max(1,value.adjusted()+1)+max(0,-value.as_tuple().exponent)+2)
    if addition_precision>MAX_LOG_ADDITION_PRECISION:
        raise ValueError('Exact Decimal 1+x exceeds the explicit 10000-digit computation budget; no clipping or zero replacement.')
    with localcontext() as context:
        context.prec=addition_precision
        one_plus=Decimal(1)+value
    with localcontext() as context:
        context.prec=LOG_PRECISION
        result=one_plus.ln()
    if not result.is_finite() or result<0 or result==0:
        raise ValueError('Unexpected nonpositive/nonfinite ln(1+x) for positive source')
    return result

class FoldNumericPreprocessor(TransformerMixin,BaseEstimator):
    def __init__(self,feature_names,raw_feature_names):
        self.feature_names=feature_names
        self.raw_feature_names=raw_feature_names

    def _check_frame(self,X):
        if not isinstance(X,pd.DataFrame):raise TypeError('Raw input must be a DataFrame with source-row IDs as index.')
        if list(X.columns)!=list(self.raw_feature_names):raise ValueError('Raw feature names/order differ from the source schema; metadata/labels are forbidden.')
        if len(self.feature_names)!=len(self.raw_feature_names):raise ValueError('Raw/model schema lengths differ.')
        if not X.index.is_unique:raise ValueError('Duplicate source-row identifiers.')

    def _parse_frame(self,X,phase,training_constants=None):
        self._check_frame(X)
        matrix=np.full((len(X),len(self.feature_names)),np.nan,dtype=np.float64)
        audits=[];examples=[];exact_stats={};blocking=[]
        for j,(source_column,column) in enumerate(zip(self.raw_feature_names,self.feature_names)):
            raw_series=X[source_column].astype(object)
            counts=raw_series.value_counts(dropna=False).to_dict()
            mapping={};stats=Counter();exact_values=set();source_valid_values=set();float_values=set();precision_examples_saved=0;large_examples_saved=0
            constant=(training_constants or {}).get(column,None)
            for raw,count in counts.items():
                state,source_value=numeric_parse(raw,column);stats[state]+=int(count)
                if state=='missing':mapping[raw]=np.nan;continue
                problem=None;f=np.nan;value=None
                if state in {'unparseable','nonfinite'}:problem=state
                elif column==LOG_FEATURE and source_value<0:
                    stats['negative_log_source']+=int(count);problem='negative_log_source'
                else:
                    source_valid_values.add(source_value)
                    if column==LOG_FEATURE:
                        stats['log_source_valid_nonnegative']+=int(count)
                        if source_value==0:stats['log_source_zero']+=int(count)
                        if source_value.copy_abs()>FLOAT_MAX:stats['log_source_above_float64_range']+=int(count)
                        try:value=decimal_log1p_nonnegative(source_value)
                        except (ValueError,InvalidOperation,OverflowError) as error:
                            stats['log_transform_failure']+=int(count);problem='log_transform_failure: '+str(error)
                    else:value=source_value
                    if value is not None:
                        exact_values.add(value)
                        if constant is not None and value!=constant:stats['different_from_train_constant']+=int(count)
                        if value<0:stats['negative_finite']+=int(count)
                        if NUMBER.fullmatch(raw.strip()) and re.search('[eE]',raw):stats['scientific_notation']+=int(count)
                        if value==value.to_integral_value() and value.copy_abs()>2**53:stats['integer_abs_above_2pow53']+=int(count)
                        if column in BINARY and value not in {Decimal(0),Decimal(1)}:
                            stats['invalid_binary']+=int(count);problem='invalid_binary'
                        elif value.copy_abs()>FLOAT_MAX:
                            stats['out_of_float64_range']+=int(count);problem='out_of_float64_range'
                        else:
                            f=float(value)  # only the fixed transformed result is converted for the log feature
                            if not math.isfinite(f):stats['out_of_float64_range']+=int(count);problem='out_of_float64_range'
                            elif value!=0 and f==0:stats['underflow_to_zero']+=int(count);problem='underflow_to_zero'
                            else:
                                float_values.add(f);stats['model_finite']+=int(count)
                                if column==LOG_FEATURE:
                                    stats['log_transformed_finite']+=int(count)
                                    if source_value==0:
                                        stats['log_zero_transformed_zero' if value==0 and f==0 else 'log_zero_changed']+=int(count)
                                    if source_value.copy_abs()>FLOAT_MAX:
                                        stats['log_large_source_transformed_finite']+=int(count)
                                        if large_examples_saved<2:
                                            ref=raw_series.index[raw_series.eq(raw)][0]
                                            examples.append({'phase':phase,'column':column,'issue':'large_raw_quantity_to_finite_log',
                                                'source_row_number':str(ref),'raw':raw,'transformed_Decimal':str(value),'float64_repr':repr(f)})
                                            large_examples_saved+=1
                                if Decimal.from_float(f)!=value:
                                    stats['finite_cells_rounded_in_float64']+=int(count)
                                    if value==value.to_integral_value():stats['integer_cells_changed_in_float64']+=int(count)
                                    if precision_examples_saved<2:
                                        ref=raw_series.index[raw_series.eq(raw)][0]
                                        examples.append({'phase':phase,'column':column,'issue':'finite_float64_rounding',
                                            'source_row_number':str(ref),'raw':raw,'transformed_Decimal':str(value) if column==LOG_FEATURE else '', 'float64_repr':repr(f)})
                                        precision_examples_saved+=1
                mapping[raw]=f
                if problem:
                    ref=raw_series.index[raw_series.eq(raw)][0]
                    blocking.append({'phase':phase,'column':column,'issue':problem,'source_row_number':str(ref),'raw':raw,'count':int(count)})
            exact_stats[column]={'distinct_nonmissing':len(exact_values),'constant_value':next(iter(exact_values)) if len(exact_values)==1 else None,
                'different_from_train_constant':stats['different_from_train_constant'],'finite_count':stats['model_finite'],
                'valid_source_count':stats['log_source_valid_nonnegative'] if column==LOG_FEATURE else stats['finite']}
            stats['distinct_nonmissing_exact']=len(exact_values);stats['distinct_float64']=len(float_values)
            stats['entire_variation_collapsed_in_float64']=int(len(exact_values)>1 and len(float_values)==1)
            stats['distinct_valid_raw_source']=len(source_valid_values)
            audits.append({'phase':phase,'column':column,'raw_source_column':source_column,'rows':len(X),**{k:stats[k] for k in [
                'missing','finite','unparseable','nonfinite','invalid_binary','out_of_float64_range','underflow_to_zero','negative_finite','scientific_notation',
                'integer_abs_above_2pow53','finite_cells_rounded_in_float64','integer_cells_changed_in_float64','distinct_nonmissing_exact','distinct_float64',
                'entire_variation_collapsed_in_float64','different_from_train_constant','distinct_valid_raw_source','negative_log_source',
                'log_source_valid_nonnegative','log_source_zero','log_source_above_float64_range','log_transformed_finite',
                'log_large_source_transformed_finite','log_zero_transformed_zero','log_zero_changed','log_transform_failure']}})
            matrix[:,j]=raw_series.map(mapping).to_numpy(dtype=np.float64)
        audit=pd.DataFrame(audits)
        fatal=[];ignored=[]
        for issue in blocking:
            no_valid_train_source=(phase=='TRAIN' and exact_stats.get(LOG_FEATURE,{}).get('valid_source_count',0)==0)
            excluded_during_validation=(phase=='VALIDATION' and LOG_FEATURE not in getattr(self,'retained_features_',[]))
            permitted_excluded_log=(issue['column']==LOG_FEATURE and issue['issue'] in {'unparseable','nonfinite','negative_log_source'} and
                (no_valid_train_source or excluded_during_validation))
            (ignored if permitted_excluded_log else fatal).append(issue)
        self.last_excluded_log_issues_=ignored
        if fatal:raise ValueError('Unsafe numerical conversion; no invalid value is silently imputed or zeroed. Examples: '+json.dumps(fatal[:12],ensure_ascii=True))
        return matrix,audit,examples,exact_stats

    def _fit_impl(self,X):
        self._check_frame(X)
        matrix,audit,examples,exact=self._parse_frame(X,'TRAIN')
        exclusions=[];keep=[];self.training_constants_={}
        for column in self.feature_names:
            count=exact[column]['distinct_nonmissing']
            if count==0:
                reason='no valid finite nonnegative TRAIN values for log1p transformation' if column==LOG_FEATURE else 'all missing in TRAIN'
                exclusions.append({'column':column,'reason':reason,'exact_constant_value':''})
            elif count==1:
                value=exact[column]['constant_value'];self.training_constants_[column]=value
                exclusions.append({'column':column,'reason':'constant among nonmissing exact numerical TRAIN values','exact_constant_value':str(value)})
            else:keep.append(column)
        if not keep:raise ValueError('All candidates are unavailable/constant in this training fold.')
        self.feature_names_in_=np.asarray(self.raw_feature_names,dtype=object);self.n_features_in_=len(self.raw_feature_names)
        self.retained_features_=keep;self.retained_positions_=np.array([list(self.feature_names).index(c) for c in keep],dtype=int)
        self.exclusions_=pd.DataFrame(exclusions,columns=['column','reason','exact_constant_value'])
        self.train_audit_=audit;self.train_precision_examples_=examples;self.train_excluded_log_issues_=self.last_excluded_log_issues_.copy()
        self.train_exact_stats_=exact;self.fit_source_ids_=X.index.to_numpy(copy=True);self.n_fit_rows_=len(X)
        self.fit_call_count_=getattr(self,'fit_call_count_',0)+1
        self.imputer_=SimpleImputer(strategy='median',copy=True)
        train_kept=matrix[:,self.retained_positions_]
        self.train_missing_before_=np.isnan(train_kept).sum(axis=0)
        transformed=self.imputer_.fit_transform(train_kept)
        self.train_missing_after_=np.isnan(transformed).sum(axis=0)
        assert np.isfinite(self.imputer_.statistics_).all() and np.isfinite(transformed).all()
        self.training_medians_=dict(zip(self.retained_features_,[float(v) for v in self.imputer_.statistics_]))
        return transformed

    def fit(self,X,y=None):self._fit_impl(X);return self
    def fit_transform(self,X,y=None,**fit_params):
        if fit_params:raise TypeError('Unexpected fit parameters; source IDs belong in the frame index.')
        return self._fit_impl(X)
    def transform(self,X):
        check_is_fitted(self,'imputer_')
        matrix,audit,examples,exact=self._parse_frame(X,'VALIDATION',self.training_constants_)
        self.last_transform_audit_=audit;self.last_transform_precision_examples_=examples;self.last_transform_exact_=exact
        kept=matrix[:,self.retained_positions_]
        self.last_missing_before_=np.isnan(kept).sum(axis=0)
        transformed=self.imputer_.transform(kept)
        self.last_missing_after_=np.isnan(transformed).sum(axis=0)
        if not np.isfinite(transformed).all():raise ValueError('Unexpected nonfinite transformed output.')
        return transformed
    def get_feature_names_out(self,input_features=None):
        check_is_fitted(self,'imputer_')
        if input_features is not None and list(input_features)!=list(self.raw_feature_names):raise ValueError('Raw schema/order mismatch.')
        return np.asarray(self.retained_features_,dtype=object)

def integer_parse(raw,positive=False):
    s=raw.strip()
    if not s:return 'missing',None
    try:value=Decimal(s)
    except (InvalidOperation,ValueError,OverflowError):return 'unparseable',None
    if not value.is_finite():return 'nonfinite',None
    if not NUMBER.fullmatch(s):return 'unparseable',None
    if value<0 or (positive and value==0):return 'negative_or_zero_ID' if positive else 'negative',None
    if value!=value.to_integral_value():return 'fractional',None
    return 'valid',int(value)


FOLDS = ((1, 4, 5), (2, 5, 6), (3, 6, 7), (4, 7, 8))


def file_sha256(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(8 * 1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def array_sha256(values):
    values = np.ascontiguousarray(values, dtype=np.float64)
    h = hashlib.sha256(str(values.shape).encode('ascii'))
    h.update(values.tobytes())
    return h.hexdigest()


def ordered_ids_sha256(ids):
    return hashlib.sha256('\n'.join(map(str, ids)).encode('utf-8')).hexdigest()


def package_versions():
    return {'Python': sys.version.split()[0], **{name: md.version(name) for name in
            ('numpy', 'pandas', 'scikit-learn', 'scipy', 'joblib')}}


def check_saved_environment():
    """Fail on dependency drift before unpickling. Python version is recorded separately."""
    current = package_versions()
    mismatch = {k: (v, current.get(k)) for k, v in SAVED_ENVIRONMENT.items()
                if k != 'Python' and current.get(k) != v}
    if mismatch:
        pins = ' '.join(f'{k}=={v}' for k, v in SAVED_ENVIRONMENT.items() if k != 'Python')
        raise RuntimeError(f'Saved/current dependency mismatch: {mismatch}. Install {pins}, '
                           'restart the runtime, then import this module again.')
    return current


def validate_source_header(data_file):
    with Path(data_file).open(encoding='utf-8-sig', newline='') as stream:
        header = next(csv.reader(stream))
    if header != list(EXPECTED_SOURCE_COLUMNS):
        raise ValueError('Source CSV header/order differs from the original preprocessing '
                         'schema. Do not silently redefine the candidates.')
    return header


def _integer_values(series, column, positive=False):
    mapping = {raw: integer_parse(raw, positive) for raw in series.unique()}
    bad = [(str(ref), raw, mapping[raw][0]) for ref, raw in series.items()
           if mapping[raw][0] != 'valid']
    if bad:
        raise ValueError(f'{column}: {len(bad)} unusable metadata cells; '
                         f'source-row references/examples: {bad[:8]}')
    return pd.Series([mapping[raw][1] for raw in series], index=series.index, dtype=object)


def load_development_data(data_file, assignment_file, chunksize=25000):
    """Join existing assignments by raw stable IDs; retain strings only for deciles 0-8.

    Traversing CSV records is necessary to load development rows. No decile-9
    feature cell enters a dictionary, numeric parser, transformer or diagnostic.
    Assignments are never reconstructed or rewritten. Unusable ordering metadata
    stops this supervised artifact-fitting stage with row references.
    """
    validate_source_header(data_file)
    assign = pd.read_csv(assignment_file, dtype=str, keep_default_na=False,
                         na_filter=False, encoding='utf-8-sig')
    required = {'source_row_number', 'block_number', 'decile', 'status'}
    if not required.issubset(assign.columns):
        raise ValueError(f'Missing assignment fields: {required - set(assign.columns)}')
    if not assign.source_row_number.is_unique:
        raise ValueError('Repeated raw source-row IDs in assignments.')
    assign = assign.set_index('source_row_number', drop=False)
    aid = _integer_values(assign.source_row_number, 'assignment source_row_number', True)
    if not aid.is_unique:
        raise ValueError('Numerically equivalent source-row IDs repeat in assignments.')
    if not assign.status.eq('assigned').all():
        bad = assign.loc[~assign.status.eq('assigned')]
        raise ValueError(f'{len(bad)} existing unassigned rows require a supervised-fold '
                         f'decision; assignments not changed. Examples: {bad.head(8).to_dict("records")}')
    assign['_block'] = _integer_values(assign.block_number, 'assignment block_number')
    assign['_decile'] = _integer_values(assign.decile, 'assignment decile').astype(int)
    if set(assign._decile) != set(range(10)):
        raise ValueError('Existing assignments must cover deciles 0-9 only.')
    if not assign.groupby('_block')['_decile'].nunique().eq(1).all():
        raise ValueError('An existing block crosses deciles.')

    meta = pd.concat(pd.read_csv(data_file, usecols=METADATA, dtype=str,
                     keep_default_na=False, na_filter=False, chunksize=chunksize,
                     encoding='utf-8-sig'), ignore_index=True)[METADATA]
    if not meta.source_row_number.is_unique:
        raise ValueError('Source dataset has duplicated raw source-row IDs.')
    meta = meta.set_index('source_row_number', drop=False)
    if len(meta) != len(assign) or set(meta.index) != set(assign.index):
        raise ValueError('Dataset/assignment stable source-row sets do not reconcile.')
    meta['_source_id'] = _integer_values(meta.source_row_number, 'source_row_number', True)
    if not meta._source_id.is_unique:
        raise ValueError('Numerically equivalent source-row IDs repeat in the dataset.')
    meta['_block'] = _integer_values(meta.block_number, 'block_number')
    aligned = assign.reindex(meta.index)
    if not meta._block.eq(aligned._block).all():
        bad = meta.index[~meta._block.eq(aligned._block)].tolist()[:8]
        raise ValueError(f'Dataset/assignment block mismatch at source rows {bad}')
    meta['_decile'] = aligned._decile.to_numpy(dtype=int)
    index_parse = {v: integer_parse(v) for v in meta['index'].unique()}
    index_values = [index_parse[v][1] for v in meta['index']]
    finite_index = [v for v in index_values if v is not None]
    meta['_index'] = (pd.array(index_values, dtype='Int64')
                      if not finite_index or max(finite_index) <= np.iinfo(np.int64).max
                      else pd.Series(index_values, index=meta.index, dtype=object))
    index_issues = Counter(index_parse[v][0] for v in meta['index'])
    chrono = meta.sort_values(['_block', '_index', '_source_id'],
                             kind='mergesort', na_position='last')
    ranges = chrono.groupby('_decile')._block.agg(['min', 'max', 'size'])
    if not all(ranges.loc[d, 'max'] < ranges.loc[d+1, 'min'] for d in range(9)):
        raise ValueError('Existing decile ranges are not strictly chronologically ordered.')
    dev_meta = chrono.loc[chrono._decile.le(8)].copy()
    if not dev_meta.flag.isin(['0', '1']).all():
        bad = dev_meta.loc[~dev_meta.flag.isin(['0', '1']), ['source_row_number', 'flag']]
        raise ValueError(f'Invalid development labels: {bad.head(8).to_dict("records")}')

    # Exact lossless raw-string dictionary storage from source notebook cell 5.
    registry = {c: {} for c in RAW_CANDIDATES}
    code_parts = {c: [] for c in RAW_CANDIDATES}
    seen_parts = []
    lookup = meta['_decile']
    for chunk in pd.read_csv(data_file, usecols=['source_row_number']+RAW_CANDIDATES,
            dtype=str, keep_default_na=False, na_filter=False, chunksize=chunksize,
            encoding='utf-8-sig'):
        membership = chunk.source_row_number.map(lookup)
        if membership.isna().any():
            raise ValueError('Feature pass encountered a source ID absent from metadata.')
        part = chunk.loc[membership.between(0, 8)]
        if part.empty:
            continue
        seen_parts.append(part.source_row_number.to_numpy())
        for column in RAW_CANDIDATES:
            local_codes, unique = pd.factorize(part[column], sort=False)
            assert (local_codes >= 0).all()
            reg = registry[column]
            ids = []
            for raw in unique:
                if raw not in reg:
                    reg[raw] = len(reg)
                ids.append(reg[raw])
            assert len(reg) < np.iinfo(np.int32).max
            code_parts[column].append(np.asarray(ids, dtype=np.int32)[local_codes])
    seen = pd.Index(np.concatenate(seen_parts), name='source_row_number')
    expected = meta.index[meta._decile.le(8)]
    if not seen.equals(expected):
        raise ValueError('Feature-pass IDs/order differ from expected development membership.')
    features = {}
    for column in RAW_CANDIDATES:
        features[column] = pd.Categorical.from_codes(np.concatenate(code_parts[column]),
                                                    categories=list(registry[column]), ordered=False)
    X_dev = pd.DataFrame(features, index=seen)
    assert list(X_dev.columns) == RAW_CANDIDATES and len(X_dev) == len(dev_meta)
    assert not X_dev.index.isin(meta.index[meta._decile.eq(9)]).any()
    # Only development labels are converted. Reserved labels are not used in fitting.
    dev_meta['_label'] = dev_meta.flag.astype(int)
    info = {'rows': len(meta), 'columns': len(EXPECTED_SOURCE_COLUMNS),
            'development_rows': len(dev_meta), 'reserved_rows': int(meta._decile.eq(9).sum()),
            'index_status_counts': dict(index_issues), 'decile_ranges': ranges.to_dict('index')}
    return X_dev, dev_meta, info


def fold_source_ids(dev_meta, fold_number):
    _, last, val = next(f for f in FOLDS if f[0] == fold_number)
    train = dev_meta.loc[dev_meta._decile.between(0, last)]
    valid = dev_meta.loc[dev_meta._decile.eq(val)]
    if train.empty or valid.empty or train._block.max() >= valid._block.min():
        raise ValueError(f'Fold {fold_number} is empty or has invalid chronological coverage.')
    for label, portion in [('train', train), ('validation', valid)]:
        if set(portion._label.unique()) != {0, 1}:
            raise ValueError(f'Fold {fold_number} {label} lacks both classes.')
    return pd.Index(train.index), pd.Index(valid.index)


def load_fold_preprocessor(path, data_sha256=None, assignment_sha256=None):
    check_saved_environment()
    pre = joblib.load(path)
    if type(pre) is not FoldNumericPreprocessor:
        raise TypeError('Artifact is not the shared module FoldNumericPreprocessor.')
    metadata = pre.artifact_metadata_
    if metadata['module_sha256'] != file_sha256(__file__):
        raise ValueError('Preprocessing module differs from the one used to save this artifact.')
    for name, expected in [('source_dataset_sha256', data_sha256),
                           ('assignment_sha256', assignment_sha256)]:
        if expected is not None and metadata[name] != expected:
            raise ValueError(f'Artifact {name} differs from the provided input.')
    if list(pre.raw_feature_names) != RAW_CANDIDATES or list(pre.feature_names) != CANDIDATES:
        raise ValueError('Saved ordered raw/model candidate schema differs from the module.')
    if metadata['retained_features'] != pre.get_feature_names_out().tolist():
        raise ValueError('Saved retained feature order is inconsistent.')
    if metadata['training_medians'] != pre.training_medians_:
        raise ValueError('Saved training median metadata is inconsistent.')
    return pre


def _extract_definition(source, name):
    node = next(x for x in ast.parse(source).body
                if isinstance(x, (ast.FunctionDef, ast.ClassDef)) and x.name == name)
    start = min([node.lineno] + [d.lineno for d in getattr(node, 'decorator_list', [])])
    return '\n'.join(source.splitlines()[start-1:node.end_lineno])


def verify_original_equivalence(notebook_path):
    """Compare copied definitions and independent original/module synthetic fits."""
    import nbformat
    notebook_path = Path(notebook_path)
    if file_sha256(notebook_path) != SOURCE_NOTEBOOK_SHA256:
        raise ValueError('Reference preprocessing notebook changed since extraction.')
    notebook = nbformat.read(notebook_path, as_version=4)
    own_source = Path(__file__).read_text(encoding='utf-8')
    namespace = globals().copy()
    namespace['__name__'] = 'bccc_reference_notebook'
    schema_source = notebook.cells[1].source
    settings = schema_source[schema_source.index('RAW_LOG_SOURCE='):schema_source.index('with INPUT.open')]
    schema = schema_source[schema_source.index('METADATA='):schema_source.index('versions=')]
    namespace['HEADER'] = list(EXPECTED_SOURCE_COLUMNS)
    exec(settings + '\n' + schema, namespace)
    original_names = ['numeric_parse', 'decimal_log1p_nonnegative', 'FoldNumericPreprocessor']
    definitions = {}
    for name in original_names:
        reference = _extract_definition(notebook.cells[7].source, name)
        copied = _extract_definition(own_source, name)
        definitions[name] = ast.dump(ast.parse(reference), include_attributes=False) == ast.dump(ast.parse(copied), include_attributes=False)
        assert definitions[name], f'Original definition changed: {name}'
        exec(reference, namespace)
    assert namespace['RAW_CANDIDATES'] == RAW_CANDIDATES
    assert namespace['CANDIDATES'] == CANDIDATES and namespace['BINARY'] == BINARY
    Reference = namespace['FoldNumericPreprocessor']
    raw_names = ['value', 'gas_used', 'effective_gas_price', 'gas_price_ratio',
                 'token_transfer_amount', 'is_same_address', 'erc_20_Log_Quantity']
    output_names = [LOG_FEATURE if x == RAW_LOG_SOURCE else x for x in raw_names]
    frame = pd.DataFrame({
        'value': ['0', '1', '9007199254740993', '3', '4', '5'],
        'gas_used': ['21000', '22000', '23000', '24000', '25000', '26000'],
        'effective_gas_price': ['7', '7.0', '7', '7.00', '7', '7'],
        'gas_price_ratio': ['', '', '', '', '', ''],
        'token_transfer_amount': ['0', '', '1e400', '3', '6', '0.0'],
        'is_same_address': ['True', 'False', '1', '0', '1', '0'],
        'erc_20_Log_Quantity': ['-3', '-2', '-1', '0', '1', '2']
    }, index=[f'synthetic-{i}' for i in range(6)])[raw_names]
    params = dict(feature_names=tuple(output_names), raw_feature_names=tuple(raw_names))
    a, b = Reference(**params), FoldNumericPreprocessor(**params)
    xa, xb = a.fit_transform(frame), b.fit_transform(frame)
    assert np.array_equal(xa, xb)
    assert a.feature_names == b.feature_names and a.raw_feature_names == b.raw_feature_names
    pd.testing.assert_frame_equal(a.exclusions_, b.exclusions_, check_exact=True)
    assert a.training_medians_ == b.training_medians_
    assert a.retained_features_ == b.retained_features_
    assert np.array_equal(a.transform(frame), b.transform(frame))
    log_pos = b.retained_features_.index(LOG_FEATURE)
    assert xb[0, log_pos] == 0 and xb[5, log_pos] == 0
    assert math.isfinite(xb[2, log_pos]) and xb[1, log_pos] == b.training_medians_[LOG_FEATURE]
    results = {'definition_AST_identity': definitions, 'full_candidate_order_equal': True,
               'synthetic_train_rows': len(frame), 'synthetic_exclusions_equal': True,
               'synthetic_medians_equal': True, 'synthetic_arrays_bitwise_equal': True,
               'zero_blank_1e400_and_negative_existing_ERC_log': 'PASS', 'error_cases': []}

    def outcome(cls, values, transform=False):
        try:
            instance = cls(**params)
            if transform:
                instance.fit(frame)
                instance.transform(values)
            else:
                instance.fit_transform(values)
        except Exception as error:
            return type(error).__name__, str(error)
        return None

    for label, column, raw in [('negative token', RAW_LOG_SOURCE, '-1'),
            ('invalid token', RAW_LOG_SOURCE, 'not-a-number'),
            ('infinite token', RAW_LOG_SOURCE, 'inf'), ('NaN token', RAW_LOG_SOURCE, 'NaN'),
            ('underflow token', RAW_LOG_SOURCE, '1e-1000'),
            ('out-of-range ordinary feature', 'value', '1e400'),
            ('invalid binary', 'is_same_address', '2')]:
        altered = frame.copy(); altered.loc[altered.index[0], column] = raw
        for phase in ('fit', 'transform'):
            oa = outcome(Reference, altered, phase == 'transform')
            ob = outcome(FoldNumericPreprocessor, altered, phase == 'transform')
            assert oa is not None and oa == ob, (label, phase, oa, ob)
        results['error_cases'].append({'case': label, 'fit_and_transform_same_error': True})
    reversed_frame = frame[raw_names[::-1]]
    assert outcome(Reference, reversed_frame) == outcome(FoldNumericPreprocessor, reversed_frame)
    assert outcome(Reference, reversed_frame) is not None
    results['reversed_schema_rejected_identically'] = True
    for source_values, label in [(['']*6, 'all blank log source'),
                                (['-1', 'inf', 'bad', 'NaN', '-2', '-3'], 'no valid log source'),
                                (['0', '0.0', '', '0', '0', '0'], 'constant zero log source')]:
        altered = frame.copy(); altered[RAW_LOG_SOURCE] = source_values
        aa, bb = Reference(**params), FoldNumericPreprocessor(**params)
        assert np.array_equal(aa.fit_transform(altered), bb.fit_transform(altered))
        pd.testing.assert_frame_equal(aa.exclusions_, bb.exclusions_, check_exact=True)
        assert LOG_FEATURE not in bb.retained_features_ and LOG_FEATURE not in bb.training_medians_
        assert np.array_equal(aa.transform(frame), bb.transform(frame))
        results[label] = 'same training-only exclusion; no invented median; frozen in validation'
    results['fixed_transform_1e_minus_40_nonzero'] = bool(
        decimal_log1p_nonnegative(Decimal('1e-40')) == namespace['decimal_log1p_nonnegative'](Decimal('1e-40')) > 0)
    return results


def _portion_summary(meta):
    return {'rows': len(meta), 'flag0': int(meta._label.eq(0).sum()),
            'flag1': int(meta._label.eq(1).sum()),
            'flag1_prevalence': float(meta._label.mean()),
            'block_min': int(meta._block.min()), 'block_max': int(meta._block.max())}


def fit_save_preprocessors(data_file, assignment_file, reference_notebook,
                           output_dir, summary_file, chunksize=25000):
    """Reproduce the four real fits and save only compact fitted objects + one TXT."""
    started = time.perf_counter()
    data_file, assignment_file, reference_notebook = map(Path, (data_file, assignment_file, reference_notebook))
    output_dir, summary_file = Path(output_dir), Path(summary_file)
    output_paths = [output_dir / f'fold_{i}.joblib' for i, _, _ in FOLDS]
    existing = [str(p) for p in [*output_paths, summary_file] if p.exists()]
    if existing:
        raise FileExistsError('Refuse to overwrite existing artifacts: '+', '.join(existing))
    protected = [data_file, assignment_file, reference_notebook]
    hashes_before = {str(p.resolve()): file_sha256(p) for p in protected}
    stats_before = {str(p.resolve()): (p.stat().st_size, p.stat().st_mtime_ns) for p in protected}
    module_hash = file_sha256(__file__)
    print('Verifying unchanged original definitions and synthetic behavior...', flush=True)
    synthetic = verify_original_equivalence(reference_notebook)
    print('Synthetic comparison PASS. Loading raw development rows by source ID...', flush=True)
    X_dev, dev_meta, info = load_development_data(data_file, assignment_file, chunksize)
    print(f'Raw development view: {X_dev.shape}; decile 9 excluded.', flush=True)
    assert list(X_dev.columns) == RAW_CANDIDATES
    output_dir.mkdir(parents=True, exist_ok=True)
    records, reload_payload, artifacts = [], [], []
    for fold, last, val in FOLDS:
        train_ids, val_ids = fold_source_ids(dev_meta, fold)
        assert not train_ids.isin(val_ids).any()
        train = X_dev.loc[train_ids, RAW_CANDIDATES]
        valid = X_dev.loc[val_ids, RAW_CANDIDATES]
        pre = FoldNumericPreprocessor(feature_names=tuple(CANDIDATES), raw_feature_names=tuple(RAW_CANDIDATES))
        train_array = pre.fit_transform(train)
        medians_before = pre.imputer_.statistics_.copy()
        retained_before = list(pre.retained_features_)
        val_array = pre.transform(valid)
        val_audit = pre.last_transform_audit_.copy()
        val_missing_before = pre.last_missing_before_.copy()
        val_missing_after = pre.last_missing_after_.copy()
        assert np.isfinite(train_array).all() and np.isfinite(val_array).all()
        assert pd.Index(pre.fit_source_ids_).equals(train_ids) and pre.fit_call_count_ == 1
        assert dev_meta.loc[pre.fit_source_ids_, '_decile'].between(0, last).all()
        assert not pd.Index(pre.fit_source_ids_).isin(val_ids).any()
        # The deterministic first eight chronologically ordered validation rows.
        sample = valid.head(8)
        before_save = pre.transform(sample)
        assert np.array_equal(medians_before, pre.imputer_.statistics_)
        assert retained_before == pre.retained_features_ and pre.fit_call_count_ == 1
        metadata = {
            'artifact_format': 'BCCC fold preprocessor v1', 'fold': fold,
            'train_deciles': list(range(last+1)), 'validation_decile': val,
            'raw_input_columns': list(RAW_CANDIDATES), 'transformed_candidates': list(CANDIDATES),
            'retained_features': list(pre.retained_features_),
            'training_exclusions': pre.exclusions_.to_dict('records'),
            'training_medians': pre.training_medians_, 'package_versions': package_versions(),
            'source_dataset_sha256': hashes_before[str(data_file.resolve())],
            'assignment_sha256': hashes_before[str(assignment_file.resolve())],
            'source_notebook_sha256': hashes_before[str(reference_notebook.resolve())],
            'module_sha256': module_hash,
            'training': _portion_summary(dev_meta.loc[train_ids]),
            'validation': _portion_summary(dev_meta.loc[val_ids]),
            'ordered_fit_source_ids_sha256': ordered_ids_sha256(train_ids),
            'fit_scope_exact': True, 'fit_call_count': 1,
            'verification_sample_rule': 'first 8 chronologically ordered validation source IDs; no random sampling',
            'verification_sample_ids': sample.index.tolist(),
            'verification_sample_sha256': array_sha256(before_save),
            'training_missing_before': int(pre.train_missing_before_.sum()),
            'training_missing_after': int(pre.train_missing_after_.sum()),
            'validation_missing_before': int(val_missing_before.sum()),
            'validation_missing_after': int(val_missing_after.sum()),
            'float32_out_of_range_train_cells': int((np.abs(train_array) > np.finfo(np.float32).max).sum()),
            'float32_out_of_range_validation_cells': int((np.abs(val_array) > np.finfo(np.float32).max).sum()),
            'log_source_audit_train': pre.train_audit_.loc[pre.train_audit_.column.eq(LOG_FEATURE)].to_dict('records'),
            'log_source_audit_validation': val_audit.loc[val_audit.column.eq(LOG_FEATURE)].to_dict('records'),
            'conversion_audit_train': pre.train_audit_.to_dict('records'),
            'conversion_audit_validation': val_audit.to_dict('records'),
        }
        pre.artifact_metadata_ = metadata
        path = output_dir / f'fold_{fold}.joblib'
        joblib.dump(pre, path, compress=3)
        loaded = load_fold_preprocessor(path, metadata['source_dataset_sha256'], metadata['assignment_sha256'])
        after_reload = loaded.transform(sample)
        assert np.array_equal(before_save, after_reload)
        assert loaded.training_medians_ == pre.training_medians_ and loaded.retained_features_ == pre.retained_features_
        pd.testing.assert_frame_equal(loaded.exclusions_, pre.exclusions_, check_exact=True)
        metadata['same_process_reload_bitwise_equal'] = True
        records.append(metadata)
        artifacts.append({'path': str(path.resolve()), 'bytes': path.stat().st_size, 'sha256': file_sha256(path)})
        reload_payload.append({'fold': fold, 'artifact': str(path.resolve()),
                               'ids': sample.index.tolist(), 'records': sample.astype(object).values.tolist(),
                               'expected_sha256': array_sha256(before_save)})
        print(f'Fold {fold}: {len(train):,} train / {len(valid):,} validation; '
              f'{len(pre.retained_features_)}/{len(CANDIDATES)} retained; save/reload PASS.', flush=True)
        del train, valid, pre, loaded, train_array, val_array, before_save, after_reload
        gc.collect()

    # This is a separate interpreter. It imports the module before joblib.load.
    fresh_code = '''import json,sys
import numpy as np,pandas as pd
import bccc_preprocessing as bp
payload=json.load(sys.stdin);out=[]
for item in payload:
    pre=bp.load_fold_preprocessor(item['artifact'])
    frame=pd.DataFrame(item['records'],index=item['ids'],columns=bp.RAW_CANDIDATES)
    values=pre.transform(frame)
    actual=bp.array_sha256(values)
    assert actual==item['expected_sha256']
    assert pre.__class__.__module__=='bccc_preprocessing'
    assert pre.fit_call_count_==1
    out.append({'fold':item['fold'],'fresh_process_sha256_matches':True,'class_module':pre.__class__.__module__})
print(json.dumps(out))
'''
    process = subprocess.run([sys.executable, '-B', '-c', fresh_code], input=json.dumps(reload_payload),
                             text=True, capture_output=True, cwd=str(Path(__file__).resolve().parent),
                             check=True, timeout=180)
    fresh_results = json.loads(process.stdout.strip())
    assert len(fresh_results) == 4 and all(r['fresh_process_sha256_matches'] for r in fresh_results)
    print('Fresh Python process: all four saved objects loaded; sample hashes match.', flush=True)
    hashes_after = {str(p.resolve()): file_sha256(p) for p in protected}
    stats_after = {str(p.resolve()): (p.stat().st_size, p.stat().st_mtime_ns) for p in protected}
    assert hashes_before == hashes_after and stats_before == stats_after
    assert file_sha256(__file__) == module_hash
    write_reuse_summary(summary_file, protected, hashes_before, hashes_after, info,
                        module_hash, artifacts, records, synthetic, fresh_results,
                        time.perf_counter()-started)
    print('COMPLETE: protected hashes unchanged. No model training or decile-9 evaluation.', flush=True)
    return records


def write_reuse_summary(path, protected, before, after, info, module_hash, artifacts,
                        records, synthetic, fresh_results, elapsed):
    sections = []
    def put(title, content):
        sections.append(title+'\n'+'-'*len(title)+'\n'+content+'\n')
    def dump(value):
        return json.dumps(value, indent=2, ensure_ascii=True, default=lambda x: int(x) if isinstance(x, np.integer) else str(x))
    pins = ' '.join(f'{k}=={v}' for k, v in SAVED_ENVIRONMENT.items() if k != 'Python')
    put('BCCC REUSABLE PREPROCESSING SUMMARY',
        'ALL VERIFICATIONS PASS. Four development-fold preprocessors fitted and saved. '
        'No Random Forest or Dummy model was trained. No correlation pruning, resampling, '
        'threshold selection, final 0-8 preprocessor fit, or decile-9 feature evaluation occurred.')
    put('Protected inputs and hashes', dump({'paths': [str(p.resolve()) for p in protected],
        'SHA256_before': before, 'SHA256_after': after, 'all_hashes_and_size_mtime_unchanged': True,
        'actual_dataset_rows': info['rows'], 'actual_dataset_columns': info['columns'],
        'development_rows_0_to_8': info['development_rows'], 'reserved_rows_9': info['reserved_rows'],
        'transaction_index_status_counts': info['index_status_counts']}))
    put('Outputs', dump({'module': str(Path(__file__).resolve()), 'module_sha256': module_hash,
        'artifacts': artifacts, 'Colab_notebook': str(Path('BCCC_Colab_RF_Baseline.ipynb').resolve()),
        'summary': str(Path(path).resolve())}))
    put('Extraction and behavior',
        'Source: 02_BCCC_split_preprocessing.ipynb, zero-based cell 1: numeric declarations, '
        'raw/model candidate order, exclusions, binary schema, Decimal precision and range constants. '
        'Cell 7: numeric_parse, decimal_log1p_nonnegative, FoldNumericPreprocessor. '
        'Cell 3: integer_parse for ordering metadata. Cell 5 supplies the raw-string '
        'dictionary-compression approach. The four numeric/metadata definitions were copied '
        'without changing behavior; the three numerical definitions were independently checked '
        'by AST and synthetic fits. No numerical bug or numerical behavior correction was needed. '
        'New helpers package existing behavior for stable-ID loading, persistence, hashes, '
        'compatibility guards, CLI rerun and Colab use. Invalid/unassigned metadata blocks artifact '
        'fitting rather than silently changing assignments. Missing/invalid transaction indices '
        'retain the original sort-last fallback. The Colab notebook no longer has its own parser, '
        'log function, constant selection or imputer fitting.')
    put('Versions and Colab compatibility', dump(package_versions())+'\n\nInstall before importing/loading:\n'
        'python -m pip install '+pins+'\nRestart the Colab runtime after changing installed versions. '
        'The notebook includes the pinned install cell. Saved library versions must match; '
        'the loader fails explicitly on drift. Python '+SAVED_ENVIRONMENT['Python']+
        ' was used locally. A fresh local interpreter passed reload checks. Colab itself was not '
        'executed here; use a Python version supported by these exact package releases and record '
        'the actual Colab Python version. Do not assume cross-version sklearn compatibility.')
    put('Ordered source-to-candidate schema', feature_schema.to_string(index=False))
    put('Excluded input columns', '\n'.join(f'{c}: {reason}' for c, reason in exclusion_reasons.items()))
    brief_records = []
    for record in records:
        brief = {k: v for k, v in record.items() if k not in {
            'raw_input_columns', 'transformed_candidates', 'conversion_audit_train', 'conversion_audit_validation'}}
        brief['conversion_totals'] = {}
        for phase in ('train', 'validation'):
            audits = record['conversion_audit_'+phase]
            brief['conversion_totals'][phase] = {k: sum(r[k] for r in audits) for k in (
                'missing', 'unparseable', 'nonfinite', 'invalid_binary', 'out_of_float64_range',
                'underflow_to_zero', 'finite_cells_rounded_in_float64', 'integer_cells_changed_in_float64')}
        brief_records.append(brief)
    put('Per-fold coverage and saved preprocessing', dump(brief_records)+
        '\nThe common raw/candidate schema is listed once above. Full per-column conversion '
        'audits are inside each joblib object. Fold conversion totals overlap because the '
        'training histories expand; they are not independent-population counts.')
    put('Synthetic original-versus-module comparison', dump(synthetic)+
        '\nSynthetic cases use six deterministic rows and the exact original class plus shared class. '
        'Candidate order, exclusions, medians and float64 outputs match exactly. Error type and '
        'message match on both fit and transform for negative/invalid/nonfinite/underflow token '
        'quantities, a numeric range violation and invalid binary. No-valid/all-blank/constant-zero '
        'log feature exclusions have no invented median and remain frozen for validation.')
    put('Persistence verification', dump(fresh_results)+
        '\nReal checks used the first eight chronologically ordered validation source IDs per fold, '
        'with no random sampling. Before/after same-process arrays were bitwise equal; an independent '
        'fresh Python process reproduced each float64 array hash. No full transformed arrays were '
        'saved. Objects retain fit source IDs for scope validation, feature order, exclusions, '
        'medians, audit counts and metadata; they are not copies of the source dataset.')
    put('Limitations and remaining decisions',
        'Earlier whole-dataset constant/all-blank removal used future-period information. '
        'These train-only fits do not undo that exposure. Decile 9 was previously explored; '
        'it is reserved here, not never inspected. ERC features remain experimental until a '
        'matching live feature pipeline exists. Existing labels are wallet-associated; they '
        'do not independently confirm fraud for every transaction. Fold 1 has '+str(records[0]['training']['flag1'])+
        ' positive-label training rows; report its limited support. Raw strings remain unchanged; '
        'model-compatible float64 conversion can round values, with counts saved in artifacts. '
        'Random Forest additionally uses float32 internally; the training notebook validates '
        'finite float32 range before fitting and reports precision changes. No clipping or '
        'feature redefinition is introduced. Missing quantity values may become transformed zero '
        'only when the learned training median is zero; that does not establish token absence. '
        'Joblib artifacts require this exact module and compatible installed versions.')
    put('Google Drive layout and run instructions',
        'MyDrive/BCCC/\n    BCCC_cleaned.csv\n    BCCC_decile_assignments.csv\n'
        '    bccc_preprocessing.py\n    bccc_preprocessors/\n'
        '        fold_1.joblib\n        fold_2.joblib\n        fold_3.joblib\n        fold_4.joblib\n\n'
        'Copy those files/folder without editing them. Open BCCC_Colab_RF_Baseline.ipynb in Colab. '
        'The first code cell mounts Drive; edit PROJECT_DIR to the actual MyDrive/BCCC location. '
        'Run the dependency cell and restart if necessary, then import/load/validate cells. '
        'Only execute the explicitly marked model-training cell when ready. It uses loaded '
        'preprocessors.transform only, never fit/fit_transform on preprocessing. '
        'The following plotting/report cells evaluate development validation windows only '
        'at threshold 0.5. They are provided but were not executed in this task.')
    put('Exact local rerun',
        'python -B bccc_preprocessing.py --data BCCC_cleaned.csv '
        '--assignments BCCC_decile_assignments.csv '
        '--reference-notebook 02_BCCC_split_preprocessing.ipynb '
        '--output-dir bccc_preprocessors --summary BCCC_reusable_preprocessing_summary.txt\n'
        'This command refuses to overwrite existing artifacts. For a fresh rerun, move the '
        'existing four task artifacts and this task TXT to a backup location first; '
        'never move/change the protected source CSV or assignments. No model is trained by this CLI.\n'
        f'Elapsed execution seconds: {elapsed:.2f}\nUTC: {datetime.now(timezone.utc).isoformat()}')
    Path(path).write_text('\n'.join(sections), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description='Fit/save the four original BCCC fold preprocessors only.')
    parser.add_argument('--data', default='BCCC_cleaned.csv')
    parser.add_argument('--assignments', default='BCCC_decile_assignments.csv')
    parser.add_argument('--reference-notebook', default='02_BCCC_split_preprocessing.ipynb')
    parser.add_argument('--output-dir', default='bccc_preprocessors')
    parser.add_argument('--summary', default='BCCC_reusable_preprocessing_summary.txt')
    parser.add_argument('--chunksize', type=int, default=25000)
    args = parser.parse_args()
    fit_save_preprocessors(args.data, args.assignments, args.reference_notebook,
                           args.output_dir, args.summary, args.chunksize)


if __name__ == '__main__':
    # Import under its stable module name before constructing serialized classes.
    import bccc_preprocessing as shared
    shared.main()

