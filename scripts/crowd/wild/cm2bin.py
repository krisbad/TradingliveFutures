import numpy as np,glob
for p in glob.glob('/tmp/claude-0/s/494995305818/scratchpad/cm/*-*.npy'):
    a=np.load(p)
    if a.size:a[np.argsort(a[:,0],kind='stable')].astype('<f8').tofile(p[:-3]+'f64')
